import {
    AttributeValue,
    ConditionalCheckFailedException,
    GetItemCommand,
    PutItemCommand,
    QueryCommand,
} from '@aws-sdk/client-dynamodb';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { AppConfig } from './config';
import { createDynamoDbClient } from './dynamodb';
import { isCode } from './validation';

type Registration = { code: string; name: string; email: string } & ({ prefix: string } | { contact: string });
type ApiResult = { statusCode: number; body: object };

class InvalidRequest extends Error {}

function parseRegistration(event: APIGatewayProxyEvent, kind: 'technician' | 'client'): Registration {
    let input: unknown;
    try {
        input = JSON.parse(
            event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '',
        );
    } catch (error) {
        if (error instanceof SyntaxError) throw new InvalidRequest();
        throw error;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InvalidRequest();
    const data: Record<string, unknown> = Object.fromEntries(Object.entries(input));
    const extra = kind === 'technician' ? 'prefix' : 'contact';
    const extraValue = data[extra];
    const keys = ['code', 'name', 'email', extra];
    if (Object.keys(data).length !== keys.length || keys.some((key) => !(key in data))) throw new InvalidRequest();
    if (
        !isCode(data.code) ||
        typeof data.name !== 'string' ||
        !data.name.trim() ||
        typeof data.email !== 'string' ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) ||
        typeof extraValue !== 'string' ||
        !extraValue.trim()
    )
        throw new InvalidRequest();
    if (kind === 'technician') {
        if (typeof data.prefix !== 'string' || Array.from(data.prefix).length !== 2) throw new InvalidRequest();
        return { code: data.code, name: data.name, email: data.email, prefix: data.prefix };
    }
    if (typeof data.contact !== 'string') throw new InvalidRequest();
    return { code: data.code, name: data.name, email: data.email, contact: data.contact };
}

function text(value: AttributeValue | undefined): string {
    if (!value || typeof value.S !== 'string') throw new Error('Registro DynamoDB inválido');
    return value.S;
}

function cursorKey(cursor: string, kind: 'client' | 'technician'): Record<string, AttributeValue> {
    try {
        if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw new InvalidRequest();
        const bytes = Buffer.from(cursor, 'base64url');
        if (bytes.toString('base64url') !== cursor) throw new InvalidRequest();
        const value: unknown = JSON.parse(bytes.toString('utf8'));
        if (!isCode(value)) throw new InvalidRequest();
        if (kind === 'technician') {
            return { PK: { S: `TECH#${value}` }, SK: { S: 'PROFILE' } };
        }
        return {
            PK: { S: `CLIENT#${value}` },
            SK: { S: 'PROFILE' },
            GSI1PK: { S: 'CLIENTS' },
            GSI1SK: { S: `CLIENT#${value}` },
        };
    } catch (error) {
        if (error instanceof SyntaxError || error instanceof InvalidRequest) throw new InvalidRequest();
        throw error;
    }
}

function pageParameters(
    event: APIGatewayProxyEvent,
    kind: 'client' | 'technician',
): { limit: number; cursor?: Record<string, AttributeValue> } {
    const query = event.queryStringParameters || {};
    for (const key of ['limit', 'cursor']) {
        if ((event.multiValueQueryStringParameters?.[key]?.length || 0) > 1) throw new InvalidRequest();
    }
    const limitText = query.limit;
    if (limitText !== undefined && (!/^[0-9]+$/.test(limitText) || Number(limitText) < 1 || Number(limitText) > 100))
        throw new InvalidRequest();
    return {
        limit: limitText === undefined ? 50 : Number(limitText),
        cursor: query.cursor === undefined ? undefined : cursorKey(query.cursor, kind),
    };
}

export async function handleRegistration(
    event: APIGatewayProxyEvent,
    config: AppConfig,
): Promise<ApiResult | undefined> {
    const method = event.httpMethod.toUpperCase();
    const resource = event.resource;
    const createKind =
        method === 'POST' && resource === '/technicians'
            ? 'technician'
            : method === 'POST' && resource === '/clients'
            ? 'client'
            : undefined;
    const summary = method === 'GET' && resource === '/technicians/{code}/summary';
    const getKind =
        (method === 'GET' && resource === '/technicians/{code}') || summary
            ? 'technician'
            : method === 'GET' && resource === '/clients/{code}'
            ? 'client'
            : undefined;
    const list =
        method === 'GET' && resource === '/clients'
            ? 'client'
            : method === 'GET' && resource === '/technicians'
            ? 'technician'
            : undefined;
    if (!createKind && !getKind && !list) return undefined;

    try {
        const registration = createKind ? parseRegistration(event, createKind) : undefined;
        const code = getKind ? event.pathParameters?.code : undefined;
        if (getKind && !isCode(code)) throw new InvalidRequest();
        const page = list ? pageParameters(event, list) : undefined;
        const client = createDynamoDbClient(config);
        if (registration && createKind) {
            const prefix = createKind === 'technician' ? 'TECH' : 'CLIENT';
            const item: Record<string, AttributeValue> = {
                PK: { S: `${prefix}#${registration.code}` },
                SK: { S: 'PROFILE' },
                code: { S: registration.code },
                name: { S: registration.name },
                email: { S: registration.email },
            };
            if ('prefix' in registration) item.prefix = { S: registration.prefix };
            if ('contact' in registration) {
                item.contact = { S: registration.contact };
                item.GSI1PK = { S: 'CLIENTS' };
                item.GSI1SK = { S: `CLIENT#${registration.code}` };
            }
            await client.send(
                new PutItemCommand({
                    TableName: config.tableName,
                    Item: item,
                    ConditionExpression: 'attribute_not_exists(PK)',
                }),
            );
            return { statusCode: 201, body: registration };
        }
        if (getKind && code) {
            const result = await client.send(
                new GetItemCommand({
                    TableName: config.tableName,
                    Key: { PK: { S: `${getKind === 'technician' ? 'TECH' : 'CLIENT'}#${code}` }, SK: { S: 'PROFILE' } },
                    ConsistentRead: true,
                }),
            );
            if (!result.Item)
                return { statusCode: 404, body: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' } };
            const identity = {
                code: text(result.Item.code),
                name: text(result.Item.name),
            };
            if (summary) return { statusCode: 200, body: identity };
            const common = {
                ...identity,
                email: text(result.Item.email),
            };
            return {
                statusCode: 200,
                body:
                    getKind === 'technician'
                        ? { ...common, prefix: text(result.Item.prefix) }
                        : { ...common, contact: text(result.Item.contact) },
            };
        }
        if (page && list === 'technician') {
            const result = await client.send(
                new QueryCommand({
                    TableName: config.tableName,
                    IndexName: 'GSIProfiles',
                    KeyConditionExpression: '#sk = :profile AND begins_with(#pk, :prefix)',
                    ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
                    ExpressionAttributeValues: { ':profile': { S: 'PROFILE' }, ':prefix': { S: 'TECH#' } },
                    Limit: page.limit,
                    ExclusiveStartKey: page.cursor,
                }),
            );
            const items = (result.Items || []).map((item) => {
                const code = text(item.code);
                if (!isCode(code) || text(item.PK) !== `TECH#${code}` || text(item.SK) !== 'PROFILE')
                    throw new Error('Registro de técnico inválido');
                return { code, name: text(item.name) };
            });
            let nextCursor: string | null = null;
            if (result.LastEvaluatedKey) {
                const pk = text(result.LastEvaluatedKey.PK);
                const code = pk.startsWith('TECH#') ? pk.slice('TECH#'.length) : '';
                if (!isCode(code) || text(result.LastEvaluatedKey.SK) !== 'PROFILE')
                    throw new Error('Cursor de técnico inválido');
                nextCursor = Buffer.from(JSON.stringify(code)).toString('base64url');
            }
            return { statusCode: 200, body: { items, nextCursor } };
        }
        if (page && list === 'client') {
            const result = await client.send(
                new QueryCommand({
                    TableName: config.tableName,
                    IndexName: 'GSI1',
                    KeyConditionExpression: 'GSI1PK = :pk',
                    ExpressionAttributeValues: { ':pk': { S: 'CLIENTS' } },
                    Limit: page.limit,
                    ExclusiveStartKey: page.cursor,
                }),
            );
            const items = (result.Items || []).map((item) => ({ code: text(item.code), name: text(item.name) }));
            const nextCursor = result.LastEvaluatedKey
                ? Buffer.from(JSON.stringify(text(result.LastEvaluatedKey.PK).slice('CLIENT#'.length))).toString(
                      'base64url',
                  )
                : null;
            return { statusCode: 200, body: { items, nextCursor } };
        }
        throw new Error('Rota de cadastro inválida');
    } catch (error) {
        if (error instanceof InvalidRequest)
            return { statusCode: 400, body: { code: 'INVALID_REQUEST', message: 'Dados da requisição inválidos.' } };
        if (error instanceof ConditionalCheckFailedException)
            return { statusCode: 409, body: { code: 'CODE_ALREADY_EXISTS', message: 'Código já cadastrado.' } };
        console.error('Falha ao processar cadastro:', error instanceof Error ? error.name : 'erro desconhecido');
        return { statusCode: 500, body: { code: 'INTERNAL_ERROR', message: 'Erro interno ao processar cadastro.' } };
    }
}
