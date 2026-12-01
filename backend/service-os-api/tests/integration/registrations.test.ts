import { randomUUID } from 'crypto';
import { APIGatewayProxyEvent } from 'aws-lambda';
import {
    CreateTableCommand,
    DeleteTableCommand,
    DescribeTableCommand,
    DynamoDBClient,
    GetItemCommand,
    PutItemCommand,
    UpdateTableCommand,
    waitUntilTableExists,
    waitUntilTableNotExists,
} from '@aws-sdk/client-dynamodb';
import { lambdaHandler } from '../../app';

const client = new DynamoDBClient({
    region: 'us-east-1',
    endpoint: 'http://127.0.0.1:8000',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
});
const tableName = `silico-os-test-${randomUUID()}`;
const originalEnv = process.env;
let tableCreated = false;

function request(
    resource: string,
    httpMethod: string,
    options: {
        body?: object;
        key?: string;
        code?: string;
        query?: Record<string, string>;
    } = {},
): APIGatewayProxyEvent {
    return {
        resource,
        httpMethod,
        body: options.body === undefined ? null : JSON.stringify(options.body),
        isBase64Encoded: false,
        headers: options.key ? { 'x-api-key': options.key } : {},
        multiValueHeaders: {},
        pathParameters: options.code === undefined ? null : { code: options.code },
        queryStringParameters: options.query || null,
        multiValueQueryStringParameters: null,
    } as APIGatewayProxyEvent;
}

beforeAll(async () => {
    process.env = {
        ...originalEnv,
        APP_ENV: 'local',
        AWS_REGION: 'us-east-1',
        AWS_ACCESS_KEY_ID: 'local',
        AWS_SECRET_ACCESS_KEY: 'local',
        DYNAMODB_TABLE_NAME: tableName,
        DYNAMODB_ENDPOINT: 'http://127.0.0.1:8000',
        RESEND_API_KEY: 'fake',
        RESEND_FROM_EMAIL: 'test@example.com',
        CORS_ALLOWED_ORIGIN: 'http://localhost:3000',
        LOCAL_ADMIN_API_KEY: 'test-key',
    };
    delete process.env.AWS_PROFILE;
    await client.send(
        new CreateTableCommand({
            TableName: tableName,
            BillingMode: 'PAY_PER_REQUEST',
            AttributeDefinitions: [
                { AttributeName: 'PK', AttributeType: 'S' },
                { AttributeName: 'SK', AttributeType: 'S' },
                { AttributeName: 'GSI1PK', AttributeType: 'S' },
                { AttributeName: 'GSI1SK', AttributeType: 'S' },
            ],
            KeySchema: [
                { AttributeName: 'PK', KeyType: 'HASH' },
                { AttributeName: 'SK', KeyType: 'RANGE' },
            ],
            GlobalSecondaryIndexes: [
                {
                    IndexName: 'GSI1',
                    KeySchema: [
                        { AttributeName: 'GSI1PK', KeyType: 'HASH' },
                        { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
                    ],
                    Projection: { ProjectionType: 'ALL' },
                },
            ],
        }),
    );
    tableCreated = true;
    await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: tableName });
});

afterAll(async () => {
    try {
        if (tableCreated) {
            await client.send(new DeleteTableCommand({ TableName: tableName }));
            await waitUntilTableNotExists({ client, maxWaitTime: 30 }, { TableName: tableName });
        }
    } finally {
        process.env = originalEnv;
        client.destroy();
    }
});

it('cria e consulta cadastros protegidos, sem sobrescrever códigos duplicados', async () => {
    const technician = { code: 'T1', name: 'Técnico', email: 't@example.com', prefix: 'AB' };
    const customer = { code: 'Z9', name: 'Cliente', email: 'c@example.com', contact: 'Pessoa' };
    for (const [collection, input] of [
        ['/technicians', technician],
        ['/clients', customer],
    ] as const) {
        expect((await lambdaHandler(request(collection, 'POST', { body: input }))).statusCode).toBe(403);
        const created = await lambdaHandler(request(collection, 'POST', { body: input, key: 'test-key' }));
        expect(created.statusCode).toBe(201);
        expect(JSON.parse(created.body)).toEqual(input);
        const duplicate = await lambdaHandler(
            request(collection, 'POST', { body: { ...input, name: 'Outro' }, key: 'test-key' }),
        );
        expect(duplicate.statusCode).toBe(409);
        expect(JSON.parse(duplicate.body).code).toBe('CODE_ALREADY_EXISTS');
        const found = await lambdaHandler(
            request(`${collection}/{code}`, 'GET', { code: input.code, key: 'test-key' }),
        );
        expect(found.statusCode).toBe(200);
        expect(JSON.parse(found.body)).toEqual(input);
    }
});

it.each(['/technicians', '/clients'])('rejeita códigos inválidos em %s sem gravar dados', async (collection) => {
    const body =
        collection === '/technicians'
            ? { code: 'LONGER', name: 'Nome', email: 't@example.com', prefix: 'AB' }
            : { code: 'LONGER', name: 'Nome', email: 'c@example.com', contact: 'Pessoa' };
    const created = await lambdaHandler(request(collection, 'POST', { body, key: 'test-key' }));
    expect(created.statusCode).toBe(400);
    expect(JSON.parse(created.body).code).toBe('INVALID_REQUEST');
    const queried = await lambdaHandler(request(`${collection}/{code}`, 'GET', { code: 'LONGER', key: 'test-key' }));
    expect(queried.statusCode).toBe(400);
    const stored = await client.send(
        new GetItemCommand({
            TableName: tableName,
            Key: { PK: { S: `${collection === '/clients' ? 'CLIENT' : 'TECH'}#LONGER` }, SK: { S: 'PROFILE' } },
            ConsistentRead: true,
        }),
    );
    expect(stored.Item).toBeUndefined();
});

it('lista clientes sem credenciais, em páginas sem dados de contato', async () => {
    const firstClient = { code: 'C1', name: 'Cliente', email: 'c@example.com', contact: 'Pessoa' };
    const second = { code: 'C2', name: 'Outro cliente', email: 'other@example.com', contact: 'Outra pessoa' };
    for (const customer of [firstClient, second]) {
        expect((await lambdaHandler(request('/clients', 'POST', { body: customer, key: 'test-key' }))).statusCode).toBe(
            201,
        );
    }
    const first = await lambdaHandler(request('/clients', 'GET', { query: { limit: '1' } }));
    expect(first.statusCode).toBe(200);
    const page = JSON.parse(first.body);
    expect(page.items).toEqual([{ code: 'C1', name: 'Cliente' }]);
    expect(page.nextCursor).toEqual(expect.any(String));
    const next = await lambdaHandler(request('/clients', 'GET', { query: { limit: '1', cursor: page.nextCursor } }));
    expect(next.statusCode).toBe(200);
    expect(JSON.parse(next.body).items).toEqual([{ code: 'C2', name: 'Outro cliente' }]);
});

it('consulta resumo público de técnico sem liberar o cadastro completo', async () => {
    const technician = { code: 'SUM', name: 'Resumo', email: 'summary@example.com', prefix: 'RS' };
    expect(
        (await lambdaHandler(request('/technicians', 'POST', { body: technician, key: 'test-key' }))).statusCode,
    ).toBe(201);
    const summary = await lambdaHandler(request('/technicians/{code}/summary', 'GET', { code: technician.code }));
    expect(summary.statusCode).toBe(200);
    expect(JSON.parse(summary.body)).toEqual({ code: technician.code, name: technician.name });
    expect((await lambdaHandler(request('/technicians/{code}', 'GET', { code: technician.code }))).statusCode).toBe(
        403,
    );
    expect((await lambdaHandler(request('/technicians/{code}/summary', 'GET', { code: 'ABCDEF' }))).statusCode).toBe(
        400,
    );
    expect((await lambdaHandler(request('/technicians/{code}/summary', 'GET', { code: 'NONE' }))).statusCode).toBe(404);
});

it('lista técnicos anteriores à criação do índice, com paginação e sem dados privados', async () => {
    for (const [code, name] of [
        ['L1', 'Legado 1'],
        ['L2', 'Legado 2'],
    ]) {
        await client.send(
            new PutItemCommand({
                TableName: tableName,
                Item: {
                    PK: { S: `TECH#${code}` },
                    SK: { S: 'PROFILE' },
                    code: { S: code },
                    name: { S: name },
                    email: { S: 'private@example.com' },
                    prefix: { S: 'LG' },
                },
            }),
        );
    }
    await client.send(
        new PutItemCommand({
            TableName: tableName,
            Item: {
                PK: { S: 'TECH#FAKE' },
                SK: { S: 'METADATA' },
                code: { S: 'FAKE' },
                name: { S: 'Não é perfil' },
            },
        }),
    );
    await client.send(
        new UpdateTableCommand({
            TableName: tableName,
            AttributeDefinitions: [
                { AttributeName: 'PK', AttributeType: 'S' },
                { AttributeName: 'SK', AttributeType: 'S' },
            ],
            GlobalSecondaryIndexUpdates: [
                {
                    Create: {
                        IndexName: 'GSIProfiles',
                        KeySchema: [
                            { AttributeName: 'SK', KeyType: 'HASH' },
                            { AttributeName: 'PK', KeyType: 'RANGE' },
                        ],
                        Projection: { ProjectionType: 'INCLUDE', NonKeyAttributes: ['code', 'name'] },
                    },
                },
            ],
        }),
    );
    const deadline = Date.now() + 30000;
    for (;;) {
        const table = await client.send(new DescribeTableCommand({ TableName: tableName }));
        const index = table.Table?.GlobalSecondaryIndexes?.find(({ IndexName }) => IndexName === 'GSIProfiles');
        if (index?.IndexStatus === 'ACTIVE') break;
        if (Date.now() >= deadline) throw new Error('Índice GSIProfiles não ficou ativo');
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const items: { code: string; name: string }[] = [];
    let cursor: string | null = null;
    do {
        const query: Record<string, string> = { limit: '1' };
        if (cursor) query.cursor = cursor;
        const response = await lambdaHandler(request('/technicians', 'GET', { query }));
        expect(response.statusCode).toBe(200);
        const page = JSON.parse(response.body);
        expect(page.items.length).toBeLessThanOrEqual(1);
        items.push(...page.items);
        cursor = page.nextCursor;
        expect(items.length).toBeLessThan(20);
    } while (cursor);
    expect(items).toContainEqual({ code: 'L1', name: 'Legado 1' });
    expect(items).toContainEqual({ code: 'L2', name: 'Legado 2' });
    expect(items.map(({ code }) => code)).toEqual(['L1', 'L2', 'SUM', 'T1']);
    expect(items.every((item) => Object.keys(item).sort().join(',') === 'code,name')).toBe(true);
    expect((await lambdaHandler(request('/technicians', 'POST'))).statusCode).toBe(403);
});
