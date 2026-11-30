import {
    AttributeValue,
    ConditionalCheckFailedException,
    DynamoDBClient,
    GetItemCommand,
    QueryCommand,
    TransactionCanceledException,
    TransactGetItemsCommand,
    TransactWriteItemsCommand,
    UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { randomUUID } from 'crypto';

export interface ServiceOrder {
    id: string;
    technicianCode: string;
    clientCode: string;
    date: string;
    referenceCode: string;
    status: 'rascunho' | 'fechada' | 'cancelada';
    openingTime: string | null;
    closingTime: string | null;
    intervals: { start?: string | null; end?: string | null }[];
    text: string | null;
    cancellationReason: string | null;
    notificationState: 'none' | 'in_progress' | 'result_unknown' | 'manual_review_required';
    createdAt: string;
    updatedAt: string;
}

export type NewServiceOrder = ServiceOrder & { status: 'rascunho'; notificationState: 'none' };
export type OrderChanges = Partial<Pick<ServiceOrder, 'openingTime' | 'closingTime' | 'intervals' | 'text'>>;
type Item = Record<string, AttributeValue>;

export class ServiceOrderReservationConflict extends Error {
    constructor() {
        super('Já existe uma OS não cancelada para esta combinação.');
        this.name = 'ServiceOrderReservationConflict';
    }
}

export class ServiceOrderConcurrentCreationConflict extends Error {
    constructor() {
        super('Criação concorrente de OS em andamento. Tente novamente.');
        this.name = 'ServiceOrderConcurrentCreationConflict';
    }
}

function component(value: string): string {
    return value.replace(/[%#]/g, (character) => (character === '%' ? '%25' : '%23'));
}

export function reservationKey(technicianCode: string, clientCode: string, date: string): Item {
    return {
        PK: { S: `ACTIVE#${component(technicianCode)}#${component(clientCode)}#${date}` },
        SK: { S: 'SO' },
    };
}

function nullable(value: string | null): AttributeValue {
    return value === null ? { NULL: true } : { S: value };
}

function orderItem(order: NewServiceOrder): Item {
    const sortKey = `DATE#${order.date}#SO#${order.id}`;
    return {
        PK: { S: `SO#${order.id}` },
        SK: { S: 'METADATA' },
        GSI1PK: { S: `TECH#${order.technicianCode}` },
        GSI1SK: { S: sortKey },
        GSI2PK: { S: `CLIENT#${order.clientCode}` },
        GSI2SK: { S: sortKey },
        GSI3PK: { S: `TECH#${order.technicianCode}#CLIENT#${order.clientCode}` },
        GSI3SK: { S: sortKey },
        GSIMonthPK: { S: `MONTH#${order.date.slice(0, 7)}` },
        GSIMonthSK: { S: sortKey },
        id: { S: order.id },
        technicianCode: { S: order.technicianCode },
        clientCode: { S: order.clientCode },
        date: { S: order.date },
        referenceCode: { S: order.referenceCode },
        status: { S: order.status },
        openingTime: nullable(order.openingTime),
        closingTime: nullable(order.closingTime),
        intervals: {
            L: order.intervals.map((interval) => ({
                M: {
                    ...(interval.start !== undefined ? { start: nullable(interval.start) } : {}),
                    ...(interval.end !== undefined ? { end: nullable(interval.end) } : {}),
                },
            })),
        },
        text: nullable(order.text),
        cancellationReason: nullable(order.cancellationReason),
        notificationState: { S: order.notificationState },
        createdAt: { S: order.createdAt },
        updatedAt: { S: order.updatedAt },
        revision: { S: randomUUID() },
    };
}

function requiredString(item: Item, name: string): string {
    const value = item[name]?.S;
    if (typeof value !== 'string') throw new Error(`Atributo DynamoDB inválido: ${name}`);
    return value;
}

function nullableString(item: Item, name: string): string | null {
    if (item[name]?.NULL === true) return null;
    return requiredString(item, name);
}

export function readOrder(item: Item): ServiceOrder {
    const status = requiredString(item, 'status');
    const notificationState = requiredString(item, 'notificationState');
    if (status !== 'rascunho' && status !== 'fechada' && status !== 'cancelada')
        throw new Error('Status de OS inválido');
    if (
        notificationState !== 'none' &&
        notificationState !== 'in_progress' &&
        notificationState !== 'result_unknown' &&
        notificationState !== 'manual_review_required'
    )
        throw new Error('Estado de notificação inválido');
    const list = item.intervals?.L;
    if (!list) throw new Error('Intervalos de OS inválidos');
    const intervals = list.map((value) => {
        if (!value.M) throw new Error('Intervalo de OS inválido');
        const interval: ServiceOrder['intervals'][number] = {};
        if ('start' in value.M) interval.start = nullableString(value.M, 'start');
        if ('end' in value.M) interval.end = nullableString(value.M, 'end');
        return interval;
    });
    return {
        id: requiredString(item, 'id'),
        technicianCode: requiredString(item, 'technicianCode'),
        clientCode: requiredString(item, 'clientCode'),
        date: requiredString(item, 'date'),
        referenceCode: requiredString(item, 'referenceCode'),
        status,
        openingTime: nullableString(item, 'openingTime'),
        closingTime: nullableString(item, 'closingTime'),
        intervals,
        text: nullableString(item, 'text'),
        cancellationReason: nullableString(item, 'cancellationReason'),
        notificationState,
        createdAt: requiredString(item, 'createdAt'),
        updatedAt: requiredString(item, 'updatedAt'),
    };
}

async function recoverInterrupted(client: DynamoDBClient, tableName: string, item: Item): Promise<Item | undefined> {
    if (item.notificationState?.S !== 'in_progress') return item;
    const expiresAt = requiredString(item, 'attemptExpiresAt');
    const attemptId = requiredString(item, 'attemptId');
    if (!Number.isFinite(Date.parse(expiresAt))) throw new Error('Prazo de notificação inválido');
    if (Date.now() < Date.parse(expiresAt)) return item;
    try {
        const result = await client.send(
            new UpdateItemCommand({
                TableName: tableName,
                Key: { PK: item.PK, SK: item.SK },
                UpdateExpression: 'SET #state = :unknown, #updated = :updated, #revision = :revision',
                ConditionExpression: '#state = :progress AND #attempt = :attempt AND #expires = :expires',
                ExpressionAttributeNames: {
                    '#state': 'notificationState',
                    '#attempt': 'attemptId',
                    '#expires': 'attemptExpiresAt',
                    '#updated': 'updatedAt',
                    '#revision': 'revision',
                },
                ExpressionAttributeValues: {
                    ':unknown': { S: 'result_unknown' },
                    ':progress': { S: 'in_progress' },
                    ':attempt': { S: attemptId },
                    ':expires': { S: expiresAt },
                    ':updated': { S: new Date().toISOString() },
                    ':revision': { S: randomUUID() },
                },
                ReturnValues: 'ALL_NEW',
            }),
        );
        if (!result.Attributes) throw new Error('Recuperação de notificação sem resultado');
        return result.Attributes;
    } catch (error) {
        if (error instanceof ConditionalCheckFailedException) return undefined;
        throw error;
    }
}

export async function getActiveServiceOrder(
    client: DynamoDBClient,
    tableName: string,
    technicianCode: string,
    clientCode: string,
    date: string,
): Promise<ServiceOrder | undefined> {
    for (let attempt = 0; attempt < 3; attempt++) {
        const id = await getActiveServiceOrderId(client, tableName, technicianCode, clientCode, date);
        if (!id) return undefined;
        const result = await client.send(
            new TransactGetItemsCommand({
                TransactItems: [
                    { Get: { TableName: tableName, Key: reservationKey(technicianCode, clientCode, date) } },
                    { Get: { TableName: tableName, Key: { PK: { S: `SO#${id}` }, SK: { S: 'METADATA' } } } },
                ],
            }),
        );
        const reservation = result.Responses?.[0]?.Item;
        if (!reservation || requiredString(reservation, 'serviceOrderId') !== id) continue;
        let item = result.Responses?.[1]?.Item;
        if (!item) throw new Error('Reserva aponta para OS inexistente');
        item = await recoverInterrupted(client, tableName, item);
        if (!item) continue;
        const order = readOrder(item);
        if (
            order.id !== id ||
            order.technicianCode !== technicianCode ||
            order.clientCode !== clientCode ||
            order.date !== date ||
            order.status === 'cancelada'
        )
            throw new Error('Reserva de OS inconsistente');
        return order;
    }
    throw new ServiceOrderConcurrentCreationConflict();
}

export async function updateDraft(
    client: DynamoDBClient,
    tableName: string,
    id: string,
    changes: OrderChanges,
    updatedAt: string,
): Promise<ServiceOrder> {
    const names: Record<string, string> = {
        '#status': 'status',
        '#notification': 'notificationState',
        '#updated': 'updatedAt',
        '#revision': 'revision',
    };
    const values: Item = {
        ':draft': { S: 'rascunho' },
        ':none': { S: 'none' },
        ':unknown': { S: 'result_unknown' },
        ':updated': { S: updatedAt },
        ':revision': { S: randomUUID() },
    };
    const assignments = ['#updated = :updated', '#revision = :revision'];
    for (const field of ['openingTime', 'closingTime', 'intervals', 'text'] as const) {
        const value = changes[field];
        if (value === undefined) continue;
        names[`#${field}`] = field;
        if (field === 'intervals' && Array.isArray(value)) {
            values[`:${field}`] = {
                L: value.map((interval) => ({
                    M: {
                        ...(interval.start !== undefined ? { start: nullable(interval.start) } : {}),
                        ...(interval.end !== undefined ? { end: nullable(interval.end) } : {}),
                    },
                })),
            };
        } else if (typeof value === 'string' || value === null) {
            values[`:${field}`] = nullable(value);
        } else {
            throw new Error('Alteração de OS inválida');
        }
        assignments.push(`#${field} = :${field}`);
    }
    const result = await client.send(
        new UpdateItemCommand({
            TableName: tableName,
            Key: { PK: { S: `SO#${id}` }, SK: { S: 'METADATA' } },
            UpdateExpression: `SET ${assignments.join(', ')}`,
            ConditionExpression: '#status = :draft AND (#notification = :none OR #notification = :unknown)',
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: values,
            ReturnValues: 'ALL_NEW',
        }),
    );
    if (!result.Attributes) throw new Error('Atualização de OS sem resultado');
    return readOrder(result.Attributes);
}

export function orderIndex(
    month: string,
    technicianCode: string | undefined,
    clientCode: string | undefined,
): { index: string; partition: string } {
    const index = technicianCode && clientCode ? 'GSI3' : technicianCode ? 'GSI1' : clientCode ? 'GSI2' : 'GSIMonth';
    const partition =
        technicianCode && clientCode
            ? `TECH#${technicianCode}#CLIENT#${clientCode}`
            : technicianCode
            ? `TECH#${technicianCode}`
            : clientCode
            ? `CLIENT#${clientCode}`
            : `MONTH#${month}`;
    return { index, partition };
}

export async function listServiceOrders(
    client: DynamoDBClient,
    tableName: string,
    month: string,
    technicianCode: string | undefined,
    clientCode: string | undefined,
    limit: number,
    startKey?: Item,
): Promise<{ items: ServiceOrder[]; lastKey?: Item }> {
    const { index, partition } = orderIndex(month, technicianCode, clientCode);
    const result = await client.send(
        new QueryCommand({
            TableName: tableName,
            IndexName: index,
            KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :month)',
            ExpressionAttributeNames: { '#pk': `${index}PK`, '#sk': `${index}SK` },
            ExpressionAttributeValues: { ':pk': { S: partition }, ':month': { S: `DATE#${month}-` } },
            Limit: limit,
            ExclusiveStartKey: startKey,
        }),
    );
    return { items: (result.Items || []).map(readOrder), lastKey: result.LastEvaluatedKey };
}

export async function createServiceOrder(
    client: DynamoDBClient,
    tableName: string,
    order: NewServiceOrder,
): Promise<void> {
    try {
        await client.send(
            new TransactWriteItemsCommand({
                TransactItems: [
                    {
                        Put: {
                            TableName: tableName,
                            Item: orderItem(order),
                            ConditionExpression: 'attribute_not_exists(PK)',
                        },
                    },
                    {
                        Put: {
                            TableName: tableName,
                            Item: {
                                ...reservationKey(order.technicianCode, order.clientCode, order.date),
                                serviceOrderId: { S: order.id },
                            },
                            ConditionExpression: 'attribute_not_exists(PK)',
                        },
                    },
                ],
            }),
        );
    } catch (error) {
        if (
            error instanceof TransactionCanceledException &&
            error.CancellationReasons?.[0]?.Code === 'None' &&
            error.CancellationReasons?.[1]?.Code === 'ConditionalCheckFailed'
        ) {
            throw new ServiceOrderReservationConflict();
        }
        if (
            error instanceof TransactionCanceledException &&
            error.CancellationReasons?.[0]?.Code === 'None' &&
            error.CancellationReasons?.[1]?.Code === 'TransactionConflict'
        ) {
            throw new ServiceOrderConcurrentCreationConflict();
        }
        throw error;
    }
}

export async function getServiceOrder(
    client: DynamoDBClient,
    tableName: string,
    id: string,
): Promise<ServiceOrder | undefined> {
    for (let attempt = 0; attempt < 3; attempt++) {
        const result = await client.send(
            new GetItemCommand({
                TableName: tableName,
                Key: { PK: { S: `SO#${id}` }, SK: { S: 'METADATA' } },
                ConsistentRead: true,
            }),
        );
        if (!result.Item) return undefined;
        const item = await recoverInterrupted(client, tableName, result.Item);
        if (item) return readOrder(item);
    }
    throw new ServiceOrderConcurrentCreationConflict();
}

export async function getActiveServiceOrderId(
    client: DynamoDBClient,
    tableName: string,
    technicianCode: string,
    clientCode: string,
    date: string,
): Promise<string | undefined> {
    const result = await client.send(
        new GetItemCommand({
            TableName: tableName,
            Key: reservationKey(technicianCode, clientCode, date),
            ConsistentRead: true,
        }),
    );
    return result.Item ? requiredString(result.Item, 'serviceOrderId') : undefined;
}
