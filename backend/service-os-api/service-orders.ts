import { randomUUID } from 'crypto';
import { AttributeValue, ConditionalCheckFailedException, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { AppConfig } from './config';
import { createDynamoDbClient } from './dynamodb';
import { isLocalDate, isLocalTime } from './local-time';
import {
    createServiceOrder,
    getActiveServiceOrder,
    getServiceOrder,
    listServiceOrders,
    orderIndex,
    OrderChanges,
    ServiceOrder,
    ServiceOrderConcurrentCreationConflict,
    ServiceOrderReservationConflict,
    updateDraft,
} from './service-orders-store';
import { isCode } from './validation';

type ApiResult = { statusCode: number; body: object };
type SaveInput = OrderChanges & { technicianCode: string; clientCode: string; date: string };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class RequestError extends Error {
    constructor(public statusCode: number, public code: string, message: string) {
        super(message);
    }
}

function invalid(): never {
    throw new RequestError(400, 'INVALID_REQUEST', 'Dados da requisição inválidos.');
}

function parseSave(event: APIGatewayProxyEvent): SaveInput {
    let input: unknown;
    try {
        input = JSON.parse(
            event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '',
        );
    } catch (error) {
        if (error instanceof SyntaxError) invalid();
        throw error;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
    const data = Object.fromEntries(Object.entries(input));
    if (
        Object.keys(data).some(
            (key) =>
                !['technicianCode', 'clientCode', 'date', 'openingTime', 'closingTime', 'intervals', 'text'].includes(
                    key,
                ),
        ) ||
        !isCode(data.technicianCode) ||
        !isCode(data.clientCode) ||
        !isLocalDate(data.date)
    )
        return invalid();
    const result: SaveInput = { technicianCode: data.technicianCode, clientCode: data.clientCode, date: data.date };
    for (const field of ['openingTime', 'closingTime'] as const) {
        if (field in data) {
            if (data[field] !== null && !isLocalTime(data[field])) return invalid();
            result[field] = data[field];
        }
    }
    if ('text' in data) {
        if (data.text !== null && typeof data.text !== 'string') return invalid();
        result.text = data.text;
    }
    if ('intervals' in data) {
        if (!Array.isArray(data.intervals)) return invalid();
        result.intervals = data.intervals.map((value: unknown) => {
            if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
            const interval = Object.fromEntries(Object.entries(value));
            if (Object.keys(interval).some((key) => key !== 'start' && key !== 'end')) return invalid();
            const parsed: { start?: string | null; end?: string | null } = {};
            for (const field of ['start', 'end'] as const) {
                if (field in interval) {
                    if (interval[field] !== null && !isLocalTime(interval[field])) return invalid();
                    parsed[field] = interval[field];
                }
            }
            return parsed;
        });
    }
    return result;
}

function changes(input: SaveInput): OrderChanges {
    const result: OrderChanges = {};
    for (const field of ['openingTime', 'closingTime', 'text'] as const) {
        if (input[field] !== undefined) result[field] = input[field];
    }
    if (input.intervals !== undefined) result.intervals = input.intervals;
    return result;
}

function stateConflict(order: ServiceOrder): never {
    if (order.notificationState === 'manual_review_required')
        throw new RequestError(409, 'MANUAL_REVIEW_REQUIRED', 'A OS exige revisão manual.');
    if (order.notificationState === 'in_progress')
        throw new RequestError(409, 'OPERATION_IN_PROGRESS', 'Há uma operação em andamento.');
    throw new RequestError(409, 'ORDER_STATE_CONFLICT', 'A OS não pode ser alterada neste estado.');
}

function getQuery(event: APIGatewayProxyEvent): Record<string, string | undefined> {
    const query = event.queryStringParameters || {};
    if (
        Object.keys(query).some(
            (key) => !['date', 'month', 'year', 'technicianCode', 'clientCode', 'limit', 'cursor'].includes(key),
        ) ||
        Object.values(event.multiValueQueryStringParameters || {}).some((values) => (values?.length || 0) > 1)
    )
        invalid();
    return query;
}

function decodeCursor(
    cursor: string,
    month: string,
    technicianCode?: string,
    clientCode?: string,
): Record<string, AttributeValue> {
    let payload: unknown;
    try {
        if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return invalid();
        const bytes = Buffer.from(cursor, 'base64url');
        if (bytes.toString('base64url') !== cursor) return invalid();
        payload = JSON.parse(bytes.toString('utf8'));
    } catch (error) {
        if (error instanceof SyntaxError) return invalid();
        throw error;
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return invalid();
    const data = Object.fromEntries(Object.entries(payload));
    if (
        data.month !== month ||
        data.technicianCode !== (technicianCode ?? null) ||
        data.clientCode !== (clientCode ?? null) ||
        typeof data.id !== 'string' ||
        !uuidPattern.test(data.id) ||
        !isLocalDate(data.date) ||
        !data.date.startsWith(`${month}-`)
    )
        return invalid();
    const { index, partition } = orderIndex(month, technicianCode, clientCode);
    return {
        PK: { S: `SO#${data.id}` },
        SK: { S: 'METADATA' },
        [`${index}PK`]: { S: partition },
        [`${index}SK`]: { S: `DATE#${data.date}#SO#${data.id}` },
    };
}

function encodeCursor(
    key: Record<string, AttributeValue>,
    month: string,
    technicianCode?: string,
    clientCode?: string,
): string {
    const { index, partition } = orderIndex(month, technicianCode, clientCode);
    const pk = key.PK?.S;
    const sort = key[`${index}SK`]?.S;
    const match = sort?.match(/^DATE#(\d{4}-\d{2}-\d{2})#SO#(.+)$/);
    if (
        !pk ||
        !match ||
        pk !== `SO#${match[2]}` ||
        !uuidPattern.test(match[2]) ||
        !isLocalDate(match[1]) ||
        !match[1].startsWith(`${month}-`) ||
        key.SK?.S !== 'METADATA' ||
        key[`${index}PK`]?.S !== partition
    )
        throw new Error('Cursor DynamoDB inválido');
    return Buffer.from(
        JSON.stringify({
            month,
            technicianCode: technicianCode ?? null,
            clientCode: clientCode ?? null,
            date: match[1],
            id: match[2],
        }),
    ).toString('base64url');
}

export async function handleServiceOrder(
    event: APIGatewayProxyEvent,
    config: AppConfig,
): Promise<ApiResult | undefined> {
    const method = event.httpMethod.toUpperCase();
    const isCollection = event.resource === '/service-orders' && (method === 'PUT' || method === 'GET');
    const isDetail = event.resource === '/service-orders/{id}' && method === 'GET';
    if (!isCollection && !isDetail) return undefined;
    try {
        const client = createDynamoDbClient(config);
        if (isDetail) {
            const id = event.pathParameters?.id;
            if (!id || !uuidPattern.test(id)) return invalid();
            const order = await getServiceOrder(client, config.tableName, id);
            return order
                ? { statusCode: 200, body: order }
                : { statusCode: 404, body: { code: 'NOT_FOUND', message: 'OS não encontrada.' } };
        }
        if (method === 'PUT') {
            const input = parseSave(event);
            const profiles = await Promise.all(
                ['TECH', 'CLIENT'].map((prefix) =>
                    client.send(
                        new GetItemCommand({
                            TableName: config.tableName,
                            Key: {
                                PK: { S: `${prefix}#${prefix === 'TECH' ? input.technicianCode : input.clientCode}` },
                                SK: { S: 'PROFILE' },
                            },
                            ConsistentRead: true,
                        }),
                    ),
                ),
            );
            if (!profiles[0].Item) throw new RequestError(400, 'TECHNICIAN_NOT_FOUND', 'Técnico não encontrado.');
            if (!profiles[1].Item) throw new RequestError(400, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
            const prefix = profiles[0].Item.prefix?.S;
            if (!prefix) throw new Error('Cadastro de técnico inválido');
            for (let attempt = 0; attempt < 3; attempt++) {
                const current = await getActiveServiceOrder(
                    client,
                    config.tableName,
                    input.technicianCode,
                    input.clientCode,
                    input.date,
                );
                if (current) {
                    if (
                        current.status !== 'rascunho' ||
                        current.notificationState === 'in_progress' ||
                        current.notificationState === 'manual_review_required'
                    )
                        stateConflict(current);
                    try {
                        const updated = await updateDraft(
                            client,
                            config.tableName,
                            current.id,
                            changes(input),
                            new Date().toISOString(),
                        );
                        return { statusCode: 200, body: updated };
                    } catch (error) {
                        if (!(error instanceof ConditionalCheckFailedException)) throw error;
                        continue;
                    }
                }
                const now = new Date().toISOString();
                const order = {
                    id: randomUUID(),
                    technicianCode: input.technicianCode,
                    clientCode: input.clientCode,
                    date: input.date,
                    referenceCode: `${prefix}${input.date.slice(-2)}`,
                    status: 'rascunho' as const,
                    openingTime: input.openingTime ?? null,
                    closingTime: input.closingTime ?? null,
                    intervals: input.intervals ?? [],
                    text: input.text ?? null,
                    cancellationReason: null,
                    notificationState: 'none' as const,
                    createdAt: now,
                    updatedAt: now,
                };
                try {
                    await createServiceOrder(client, config.tableName, order);
                    return { statusCode: 201, body: order };
                } catch (error) {
                    if (error instanceof ServiceOrderReservationConflict) continue;
                    throw error;
                }
            }
            throw new RequestError(
                409,
                'OPERATION_IN_PROGRESS',
                'A OS foi alterada concorrentemente. Tente novamente.',
            );
        }
        const query = getQuery(event);
        if (query.date !== undefined) {
            if (
                !isLocalDate(query.date) ||
                !isCode(query.technicianCode) ||
                !isCode(query.clientCode) ||
                query.month !== undefined ||
                query.year !== undefined ||
                query.limit !== undefined ||
                query.cursor !== undefined
            )
                return invalid();
            const order = await getActiveServiceOrder(
                client,
                config.tableName,
                query.technicianCode,
                query.clientCode,
                query.date,
            );
            return order
                ? { statusCode: 200, body: order }
                : { statusCode: 404, body: { code: 'NOT_FOUND', message: 'OS não encontrada.' } };
        }
        if (
            !query.year ||
            !/^\d{1,4}$/.test(query.year) ||
            Number(query.year) < 1 ||
            !query.month ||
            !/^\d{1,2}$/.test(query.month) ||
            Number(query.month) < 1 ||
            Number(query.month) > 12 ||
            (query.technicianCode !== undefined && !isCode(query.technicianCode)) ||
            (query.clientCode !== undefined && !isCode(query.clientCode)) ||
            (query.limit !== undefined &&
                (!/^\d+$/.test(query.limit) || Number(query.limit) < 1 || Number(query.limit) > 100))
        )
            return invalid();
        const month = `${String(Number(query.year)).padStart(4, '0')}-${String(Number(query.month)).padStart(2, '0')}`;
        const startKey =
            query.cursor === undefined
                ? undefined
                : decodeCursor(query.cursor, month, query.technicianCode, query.clientCode);
        const page = await listServiceOrders(
            client,
            config.tableName,
            month,
            query.technicianCode,
            query.clientCode,
            query.limit === undefined ? 50 : Number(query.limit),
            startKey,
        );
        return {
            statusCode: 200,
            body: {
                items: page.items,
                nextCursor: page.lastKey
                    ? encodeCursor(page.lastKey, month, query.technicianCode, query.clientCode)
                    : null,
            },
        };
    } catch (error) {
        if (error instanceof RequestError)
            return { statusCode: error.statusCode, body: { code: error.code, message: error.message } };
        if (error instanceof ServiceOrderConcurrentCreationConflict)
            return { statusCode: 409, body: { code: 'OPERATION_IN_PROGRESS', message: error.message } };
        console.error('Falha ao processar OS:', error instanceof Error ? error.name : 'erro desconhecido');
        return { statusCode: 500, body: { code: 'INTERNAL_ERROR', message: 'Erro interno ao processar OS.' } };
    }
}
