import {
    AttributeValue,
    DynamoDBClient,
    GetItemCommand,
    TransactionCanceledException,
    TransactWriteItemsCommand,
} from '@aws-sdk/client-dynamodb';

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

type NewServiceOrder = ServiceOrder & { status: 'rascunho'; notificationState: 'none' };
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

function reservationKey(technicianCode: string, clientCode: string, date: string): Item {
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

function readOrder(item: Item): ServiceOrder {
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
    const result = await client.send(
        new GetItemCommand({
            TableName: tableName,
            Key: { PK: { S: `SO#${id}` }, SK: { S: 'METADATA' } },
            ConsistentRead: true,
        }),
    );
    return result.Item ? readOrder(result.Item) : undefined;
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
