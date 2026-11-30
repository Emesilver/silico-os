import { randomUUID } from 'crypto';
import { APIGatewayProxyEvent } from 'aws-lambda';
import {
    ConditionalCheckFailedException,
    CreateTableCommand,
    DeleteTableCommand,
    DynamoDBClient,
    TransactWriteItemsCommand,
    UpdateItemCommand,
    waitUntilTableExists,
    waitUntilTableNotExists,
} from '@aws-sdk/client-dynamodb';
import { lambdaHandler } from '../../app';
import * as notificationStore from '../../notification-store';
import { updateDraft } from '../../service-orders-store';

const db = new DynamoDBClient({
    region: 'us-east-1',
    endpoint: 'http://127.0.0.1:8000',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
});
const tableName = `silico-os-test-${randomUUID()}`;
const originalEnv = process.env;
let created = false;

function request(
    resource: string,
    method: string,
    options: { body?: object; query?: Record<string, string>; id?: string; key?: string } = {},
): APIGatewayProxyEvent {
    return {
        resource,
        httpMethod: method,
        body: options.body ? JSON.stringify(options.body) : null,
        isBase64Encoded: false,
        headers: options.key ? { 'x-api-key': options.key } : {},
        multiValueHeaders: {},
        pathParameters: options.id ? { id: options.id, reviewId: options.id } : null,
        queryStringParameters: options.query || null,
        multiValueQueryStringParameters: null,
    } as APIGatewayProxyEvent;
}

async function save(body: object) {
    return lambdaHandler(request('/service-orders', 'PUT', { body }));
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
    const indexes = ['GSI1', 'GSI2', 'GSI3', 'GSIMonth'];
    await db.send(
        new CreateTableCommand({
            TableName: tableName,
            BillingMode: 'PAY_PER_REQUEST',
            AttributeDefinitions: ['PK', 'SK', ...indexes.flatMap((index) => [`${index}PK`, `${index}SK`])].map(
                (AttributeName) => ({ AttributeName, AttributeType: 'S' }),
            ),
            KeySchema: [
                { AttributeName: 'PK', KeyType: 'HASH' },
                { AttributeName: 'SK', KeyType: 'RANGE' },
            ],
            GlobalSecondaryIndexes: indexes.map((index) => ({
                IndexName: index,
                KeySchema: [
                    { AttributeName: `${index}PK`, KeyType: 'HASH' },
                    { AttributeName: `${index}SK`, KeyType: 'RANGE' },
                ],
                Projection: { ProjectionType: 'ALL' },
            })),
        }),
    );
    created = true;
    await waitUntilTableExists({ client: db, maxWaitTime: 30 }, { TableName: tableName });
    for (const [resource, body] of [
        ['/technicians', { code: 'T1', name: 'Técnico', email: 't@example.com', prefix: 'AB' }],
        ['/technicians', { code: 'T2', name: 'Outro', email: 't2@example.com', prefix: 'CD' }],
        ['/clients', { code: 'C1', name: 'Cliente', email: 'c@example.com', contact: 'Pessoa' }],
        ['/clients', { code: 'C2', name: 'Outro', email: 'c2@example.com', contact: 'Pessoa' }],
    ] as const) {
        expect((await lambdaHandler(request(resource, 'POST', { body, key: 'test-key' }))).statusCode).toBe(201);
    }
});

afterAll(async () => {
    try {
        if (created) {
            await db.send(new DeleteTableCommand({ TableName: tableName }));
            await waitUntilTableNotExists({ client: db, maxWaitTime: 30 }, { TableName: tableName });
        }
    } finally {
        process.env = originalEnv;
        db.destroy();
    }
});

afterEach(() => jest.restoreAllMocks());

it('cria e atualiza parcialmente, mantém campos omitidos e lê consistentemente', async () => {
    const combination = { technicianCode: 'T1', clientCode: 'C1', date: '2026-02-28' };
    const createdResponse = await save({
        ...combination,
        openingTime: '10:00',
        intervals: [{ start: '11:00' }],
        text: 'antes',
    });
    expect(createdResponse.statusCode).toBe(201);
    const createdOrder = JSON.parse(createdResponse.body);
    expect(createdOrder).toMatchObject({
        ...combination,
        referenceCode: 'AB28',
        status: 'rascunho',
        notificationState: 'none',
    });
    expect(createdOrder.id).toMatch(/^[a-f0-9-]{36}$/);
    const updated = await save({ ...combination, closingTime: '16:15', text: null });
    expect(updated.statusCode).toBe(200);
    expect(JSON.parse(updated.body)).toMatchObject({
        id: createdOrder.id,
        openingTime: '10:00',
        closingTime: '16:15',
        intervals: [{ start: '11:00' }],
        text: null,
    });
    const byId = await lambdaHandler(request('/service-orders/{id}', 'GET', { id: createdOrder.id }));
    expect(JSON.parse(byId.body)).toEqual(JSON.parse(updated.body));
    const byCombination = await lambdaHandler(request('/service-orders', 'GET', { query: combination }));
    expect(JSON.parse(byCombination.body)).toEqual(JSON.parse(updated.body));
    const clear = await save({ ...combination, intervals: [] });
    expect(JSON.parse(clear.body).intervals).toEqual([]);
});

it('valida datas, horários, cadastros e parâmetros de consulta', async () => {
    const base = { technicianCode: 'T1', clientCode: 'C1', date: '2026-02-28' };
    for (const body of [
        { ...base, date: '2026-02-29' },
        { ...base, date: '0000-01-01' },
        { ...base, openingTime: '23:59' },
        { ...base, intervals: [{ start: '24:00' }] },
        { ...base, intervals: [{ invalid: '10:00' }] },
    ])
        expect((await save(body)).statusCode).toBe(400);
    const missingTech = await save({ ...base, technicianCode: 'NONE' });
    expect(JSON.parse(missingTech.body).code).toBe('TECHNICIAN_NOT_FOUND');
    const missingClient = await save({ ...base, clientCode: 'NONE' });
    expect(JSON.parse(missingClient.body).code).toBe('CLIENT_NOT_FOUND');
    expect(
        (
            await lambdaHandler(
                request('/service-orders', 'GET', { query: { date: base.date, month: '2', year: '2026' } }),
            )
        ).statusCode,
    ).toBe(400);
    expect((await lambdaHandler(request('/service-orders/{id}', 'GET', { id: 'invalid' }))).statusCode).toBe(400);
    expect((await save({ ...base, date: '2024-02-29' })).statusCode).toBe(201);
});

it('preserva alterações concorrentes e bloqueia OS fechada ou em operação', async () => {
    const base = { technicianCode: 'T1', clientCode: 'C2', date: '2026-03-01' };
    const initial = JSON.parse((await save(base)).body);
    const results = await Promise.all([
        save({ ...base, openingTime: '08:00' }),
        save({ ...base, text: 'texto concorrente' }),
    ]);
    expect(results.map((result) => result.statusCode)).toEqual([200, 200]);
    const current = await lambdaHandler(request('/service-orders/{id}', 'GET', { id: initial.id }));
    expect(JSON.parse(current.body)).toMatchObject({ openingTime: '08:00', text: 'texto concorrente' });
    for (const [field, value, expected] of [
        ['notificationState', 'in_progress', 'OPERATION_IN_PROGRESS'],
        ['notificationState', 'manual_review_required', 'MANUAL_REVIEW_REQUIRED'],
        ['status', 'fechada', 'ORDER_STATE_CONFLICT'],
    ]) {
        if (field === 'status') {
            await db.send(
                new UpdateItemCommand({
                    TableName: tableName,
                    Key: { PK: { S: `SO#${initial.id}` }, SK: { S: 'METADATA' } },
                    UpdateExpression: 'SET notificationState = :none',
                    ExpressionAttributeValues: { ':none': { S: 'none' } },
                }),
            );
        }
        await db.send(
            new UpdateItemCommand({
                TableName: tableName,
                Key: { PK: { S: `SO#${initial.id}` }, SK: { S: 'METADATA' } },
                UpdateExpression: 'SET #field = :value, attemptId = :attempt, attemptExpiresAt = :expires',
                ExpressionAttributeNames: { '#field': field },
                ExpressionAttributeValues: {
                    ':value': { S: value },
                    ':attempt': { S: randomUUID() },
                    ':expires': { S: '9999-12-31T23:59:59.999Z' },
                },
            }),
        );
        const denied = await save({ ...base, text: 'não deve alterar' });
        expect(denied.statusCode).toBe(409);
        expect(JSON.parse(denied.body).code).toBe(expected);
    }
});

it('pagina e filtra OSs por mês usando cada índice', async () => {
    for (const body of [
        { technicianCode: 'T1', clientCode: 'C1', date: '2026-04-01' },
        { technicianCode: 'T1', clientCode: 'C2', date: '2026-04-02' },
        { technicianCode: 'T2', clientCode: 'C1', date: '2026-04-03' },
    ])
        expect((await save(body)).statusCode).toBe(201);
    const query = { month: '4', year: '2026', limit: '1' };
    const first = JSON.parse((await lambdaHandler(request('/service-orders', 'GET', { query }))).body);
    expect(first.items).toHaveLength(1);
    expect(first.items[0].date).toBe('2026-04-01');
    const second = JSON.parse(
        (await lambdaHandler(request('/service-orders', 'GET', { query: { ...query, cursor: first.nextCursor } })))
            .body,
    );
    expect(second.items[0].date).toBe('2026-04-02');
    expect(
        (
            await lambdaHandler(
                request('/service-orders', 'GET', {
                    query: { ...query, technicianCode: 'T1', cursor: first.nextCursor },
                }),
            )
        ).statusCode,
    ).toBe(400);
    for (const [filters, expected] of [
        [{ technicianCode: 'T1' }, 2],
        [{ clientCode: 'C1' }, 2],
        [{ technicianCode: 'T1', clientCode: 'C1' }, 1],
    ] as const) {
        const response = await lambdaHandler(
            request('/service-orders', 'GET', { query: { month: '4', year: '2026', ...filters } }),
        );
        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body).items).toHaveLength(expected);
    }
    const cancelled = await save({ technicianCode: 'T2', clientCode: 'C2', date: '2026-04-04' });
    const cancelledId = JSON.parse(cancelled.body).id;
    await db.send(
        new TransactWriteItemsCommand({
            TransactItems: [
                {
                    Update: {
                        TableName: tableName,
                        Key: { PK: { S: `SO#${cancelledId}` }, SK: { S: 'METADATA' } },
                        UpdateExpression: 'SET #status = :cancelled',
                        ExpressionAttributeNames: { '#status': 'status' },
                        ExpressionAttributeValues: { ':cancelled': { S: 'cancelada' } },
                    },
                },
                {
                    Delete: {
                        TableName: tableName,
                        Key: { PK: { S: 'ACTIVE#T2#C2#2026-04-04' }, SK: { S: 'SO' } },
                    },
                },
            ],
        }),
    );
    const list = await lambdaHandler(request('/service-orders', 'GET', { query: { month: '4', year: '2026' } }));
    expect(JSON.parse(list.body).items).toContainEqual(
        expect.objectContaining({ id: cancelledId, status: 'cancelada' }),
    );
    const detail = await lambdaHandler(request('/service-orders/{id}', 'GET', { id: cancelledId }));
    expect(JSON.parse(detail.body).status).toBe('cancelada');
    const active = await lambdaHandler(
        request('/service-orders', 'GET', {
            query: { technicianCode: 'T2', clientCode: 'C2', date: '2026-04-04' },
        }),
    );
    expect(active.statusCode).toBe(404);
    await expect(
        updateDraft(db, tableName, cancelledId, { text: 'edição' }, new Date().toISOString()),
    ).rejects.toBeInstanceOf(ConditionalCheckFailedException);
});

it('valida o fechamento, envia os dados, e libera reserva somente após cancelar com sucesso', async () => {
    const fetchMock = jest
        .spyOn(global, 'fetch')
        .mockImplementation(async () => new Response('{"id":"message-1"}', { status: 200 }));
    const base = { technicianCode: 'T1', clientCode: 'C1', date: '2026-05-01' };
    const created = JSON.parse(
        (await save({ ...base, openingTime: '08:00', text: 'serviço', intervals: [{ start: '12:00' }] })).body,
    );
    const close = (closingTime: string) =>
        lambdaHandler(request('/service-orders/{id}/close', 'POST', { id: created.id, body: { closingTime } }));
    expect((await close('17:00')).statusCode).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
    await save({ ...base, intervals: [{ start: '12:00', end: '13:00' }] });
    const closed = await close('17:00');
    expect(closed.statusCode).toBe(200);
    expect(JSON.parse(closed.body)).toMatchObject({ status: 'fechada', closingTime: '17:00' });
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sent).toMatchObject({ to: ['c@example.com'], cc: ['t@example.com'], from: 'test@example.com' });
    expect(sent.text).toContain('OS AB01');
    expect(sent.text).toContain('Técnico: Técnico');
    expect(sent.text).toContain('Data: 2026-05-01');
    expect(sent.text).toContain('Abertura: 08:00');
    expect(sent.text).toContain('Intervalo: 12:00 - 13:00');
    expect(sent.text).toContain('Fechamento: 17:00');
    expect(sent.text).toContain('Total: 8h 00min');
    expect(sent.text).toContain('serviço');
    expect((await close('17:00')).statusCode).toBe(409);
    expect((await save(base)).statusCode).toBe(409);
    const cancel = () =>
        lambdaHandler(request('/service-orders/{id}/cancel', 'POST', { id: created.id, body: { reason: 'motivo' } }));
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 400 }));
    expect(JSON.parse((await cancel()).body).code).toBe('NOTIFICATION_FAILED');
    expect(JSON.parse((await lambdaHandler(request('/service-orders', 'GET', { query: base }))).body).id).toBe(
        created.id,
    );
    expect(JSON.parse((await cancel()).body)).toMatchObject({ status: 'cancelada', cancellationReason: 'motivo' });
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body)).text).toContain('OS CANCELADA');
    expect((await lambdaHandler(request('/service-orders', 'GET', { query: base }))).statusCode).toBe(404);
    const next = await save(base);
    expect(next.statusCode).toBe(201);
    expect(JSON.parse(next.body).id).not.toBe(created.id);
});

it('preserva a hora e permite nova tentativa após falha ou resultado desconhecido', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 400 }));
    const base = { technicianCode: 'T1', clientCode: 'C1', date: '2026-05-02' };
    const created = JSON.parse((await save({ ...base, openingTime: '08:00', text: 'serviço' })).body);
    const close = () =>
        lambdaHandler(
            request('/service-orders/{id}/close', 'POST', { id: created.id, body: { closingTime: '17:00' } }),
        );
    expect(JSON.parse((await close()).body).code).toBe('NOTIFICATION_FAILED');
    let order = JSON.parse((await lambdaHandler(request('/service-orders/{id}', 'GET', { id: created.id }))).body);
    expect(order).toMatchObject({ status: 'rascunho', closingTime: '17:00', notificationState: 'none' });
    fetchMock.mockRejectedValueOnce(new Error('connection lost'));
    expect(JSON.parse((await close()).body).code).toBe('NOTIFICATION_RESULT_UNKNOWN');
    order = JSON.parse((await lambdaHandler(request('/service-orders/{id}', 'GET', { id: created.id }))).body);
    expect(order).toMatchObject({ status: 'rascunho', closingTime: '17:00', notificationState: 'result_unknown' });
    fetchMock.mockResolvedValueOnce(new Response('{"id":"message-2"}', { status: 200 }));
    expect(JSON.parse((await close()).body).status).toBe('fechada');
});

it('bloqueia operações concorrentes durante o envio e recupera tentativas interrompidas', async () => {
    let finish: (value: Response) => void = () => {
        throw new Error('envio não iniciado');
    };
    let started: () => void = () => {
        throw new Error('espera não iniciada');
    };
    const startedPromise = new Promise<void>((resolve) => {
        started = resolve;
    });
    jest.spyOn(global, 'fetch').mockImplementation(() => {
        started();
        return new Promise<Response>((resolve) => {
            finish = resolve;
        });
    });
    const base = { technicianCode: 'T1', clientCode: 'C1', date: '2026-05-03' };
    const created = JSON.parse((await save({ ...base, openingTime: '08:00', text: 'serviço' })).body);
    const close = lambdaHandler(
        request('/service-orders/{id}/close', 'POST', { id: created.id, body: { closingTime: '17:00' } }),
    );
    await startedPromise;
    expect(JSON.parse((await save({ ...base, text: 'outra edição' })).body).code).toBe('OPERATION_IN_PROGRESS');
    expect(
        JSON.parse(
            (
                await lambdaHandler(
                    request('/service-orders/{id}/cancel', 'POST', { id: created.id, body: { reason: 'motivo' } }),
                )
            ).body,
        ).code,
    ).toBe('OPERATION_IN_PROGRESS');
    finish(new Response('{"id":"message-3"}', { status: 200 }));
    expect((await close).statusCode).toBe(200);
    const interrupted = JSON.parse((await save({ ...base, date: '2026-05-04' })).body);
    await db.send(
        new UpdateItemCommand({
            TableName: tableName,
            Key: { PK: { S: `SO#${interrupted.id}` }, SK: { S: 'METADATA' } },
            UpdateExpression: 'SET notificationState = :progress, attemptId = :attempt, attemptExpiresAt = :expires',
            ExpressionAttributeValues: {
                ':progress': { S: 'in_progress' },
                ':attempt': { S: randomUUID() },
                ':expires': { S: '2020-01-01T00:00:00.000Z' },
            },
        }),
    );
    const recovered = await lambdaHandler(request('/service-orders/{id}', 'GET', { id: interrupted.id }));
    expect(JSON.parse(recovered.body).notificationState).toBe('result_unknown');
    expect((await save({ ...base, date: '2026-05-04', text: 'editável' })).statusCode).toBe(200);
});

it('permite resolução administrativa idempotente, sem reenvio, e remove a reserva ao concluir cancelamento', async () => {
    const fetchMock = jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(new Response('{"id":"message-review"}', { status: 200 }));
    jest.spyOn(notificationStore, 'completeAttempt').mockRejectedValue(new Error('persistência indisponível'));
    const base = { technicianCode: 'T2', clientCode: 'C2', date: '2026-05-05' };
    const created = JSON.parse((await save(base)).body);
    const cancel = await lambdaHandler(
        request('/service-orders/{id}/cancel', 'POST', { id: created.id, body: { reason: 'motivo' } }),
    );
    expect(JSON.parse(cancel.body).code).toBe('NOTIFICATION_STATE_UNCERTAIN');
    expect(JSON.parse((await save({ ...base, text: 'bloqueado' })).body).code).toBe('MANUAL_REVIEW_REQUIRED');
    expect((await lambdaHandler(request('/admin/notification-reviews', 'GET'))).statusCode).toBe(403);
    const listed = await lambdaHandler(
        request('/admin/notification-reviews', 'GET', { key: 'test-key', query: { limit: '1' } }),
    );
    const review = JSON.parse(listed.body).items.find(
        (item: { serviceOrderId: string }) => item.serviceOrderId === created.id,
    );
    expect(review).toMatchObject({
        state: 'pending',
        operation: 'cancel',
        resendMessageId: 'message-review',
        cancellationReason: 'motivo',
    });
    const detail = await lambdaHandler(
        request('/admin/notification-reviews/{reviewId}', 'GET', { key: 'test-key', id: review.id }),
    );
    expect(JSON.parse(detail.body)).toEqual(review);
    const resolution = { action: 'complete', resendVerified: true, justification: 'Verificado no Resend' };
    const resolve = (body: object) =>
        lambdaHandler(
            request('/admin/notification-reviews/{reviewId}/resolve', 'POST', {
                key: 'test-key',
                id: review.id,
                body,
            }),
        );
    expect((await resolve({ ...resolution, resendVerified: false })).statusCode).toBe(400);
    expect((await resolve({ ...resolution, justification: '  ' })).statusCode).toBe(400);
    const resolved = await resolve(resolution);
    expect(JSON.parse(resolved.body)).toMatchObject({
        state: 'resolved',
        resultingStatus: 'cancelada',
        ...resolution,
    });
    expect(JSON.parse((await resolve(resolution)).body)).toEqual(JSON.parse(resolved.body));
    expect((await resolve({ ...resolution, action: 'allow_retry' })).statusCode).toBe(409);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await lambdaHandler(request('/service-orders', 'GET', { query: base }))).statusCode).toBe(404);
    expect((await save(base)).statusCode).toBe(201);
});

it('libera nova tentativa após revisão e mantém somente a resolução administrativa mais recente', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(
        async () => new Response('{"id":"message-review"}', { status: 200 }),
    );
    const failCompletion = jest.spyOn(notificationStore, 'completeAttempt').mockRejectedValue(new Error('falha'));
    const base = { technicianCode: 'T2', clientCode: 'C2', date: '2026-05-06' };
    const created = JSON.parse((await save({ ...base, openingTime: '08:00', text: 'serviço' })).body);
    const close = () =>
        lambdaHandler(
            request('/service-orders/{id}/close', 'POST', { id: created.id, body: { closingTime: '17:00' } }),
        );
    expect(JSON.parse((await close()).body).code).toBe('NOTIFICATION_STATE_UNCERTAIN');
    const list = async () =>
        JSON.parse((await lambdaHandler(request('/admin/notification-reviews', 'GET', { key: 'test-key' }))).body)
            .items;
    const first = (await list()).find((item: { serviceOrderId: string }) => item.serviceOrderId === created.id);
    const resolve = (id: string, action: string) =>
        lambdaHandler(
            request('/admin/notification-reviews/{reviewId}/resolve', 'POST', {
                key: 'test-key',
                id,
                body: { action, resendVerified: true, justification: 'Verificado' },
            }),
        );
    const response = await resolve(first.id, 'allow_retry');
    expect(JSON.parse(response.body)).toMatchObject({ state: 'resolved', resultingStatus: 'rascunho' });
    expect(
        JSON.parse((await lambdaHandler(request('/service-orders/{id}', 'GET', { id: created.id }))).body),
    ).toMatchObject({
        status: 'rascunho',
        notificationState: 'none',
        closingTime: '17:00',
    });
    expect(JSON.parse((await close()).body).code).toBe('NOTIFICATION_STATE_UNCERTAIN');
    const second = (await list()).find((item: { serviceOrderId: string }) => item.serviceOrderId === created.id);
    expect(second.id).not.toBe(first.id);
    expect(
        (
            await lambdaHandler(
                request('/admin/notification-reviews/{reviewId}', 'GET', { key: 'test-key', id: first.id }),
            )
        ).statusCode,
    ).toBe(200);
    expect(JSON.parse((await resolve(second.id, 'complete')).body).resultingStatus).toBe('fechada');
    expect(
        (
            await lambdaHandler(
                request('/admin/notification-reviews/{reviewId}', 'GET', { key: 'test-key', id: first.id }),
            )
        ).statusCode,
    ).toBe(404);
    expect(failCompletion).toHaveBeenCalledTimes(2);
});

it('não envia fechamento se uma edição ocorrer depois da validação', async () => {
    const fetchMock = jest
        .spyOn(global, 'fetch')
        .mockImplementation(async () => new Response('{"id":"message"}', { status: 200 }));
    const base = { technicianCode: 'T1', clientCode: 'C2', date: '2026-05-07' };
    const created = JSON.parse((await save({ ...base, openingTime: '08:00', text: 'antes' })).body);
    const begin = notificationStore.beginAttempt;
    jest.spyOn(notificationStore, 'beginAttempt').mockImplementation(async (...args) => {
        expect((await save({ ...base, intervals: [{ start: '12:00' }] })).statusCode).toBe(200);
        return begin(...args);
    });
    const response = await lambdaHandler(
        request('/service-orders/{id}/close', 'POST', { id: created.id, body: { closingTime: '17:00' } }),
    );
    expect(response.statusCode).toBe(409);
    expect(JSON.parse(response.body).code).toBe('OPERATION_IN_PROGRESS');
    expect(fetchMock).not.toHaveBeenCalled();
});

it('reconhece conclusão persistida quando a resposta da transação é perdida', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response('{"id":"message"}', { status: 200 }));
    const complete = notificationStore.completeAttempt;
    jest.spyOn(notificationStore, 'completeAttempt').mockImplementation(async (...args) => {
        await complete(...args);
        throw new Error('resposta perdida');
    });
    const base = { technicianCode: 'T1', clientCode: 'C2', date: '2026-05-10' };
    const created = JSON.parse((await save(base)).body);
    const response = await lambdaHandler(
        request('/service-orders/{id}/cancel', 'POST', { id: created.id, body: { reason: 'motivo' } }),
    );
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({ status: 'cancelada', notificationState: 'none' });
    expect((await lambdaHandler(request('/service-orders', 'GET', { query: base }))).statusCode).toBe(404);
});

it('pagina revisões pendentes e serializa resoluções concorrentes', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response('{"id":"message"}', { status: 200 }));
    jest.spyOn(notificationStore, 'completeAttempt').mockRejectedValue(new Error('falha'));
    for (const date of ['2026-05-08', '2026-05-09']) {
        const order = JSON.parse((await save({ technicianCode: 'T2', clientCode: 'C1', date })).body);
        expect(
            JSON.parse(
                (
                    await lambdaHandler(
                        request('/service-orders/{id}/cancel', 'POST', { id: order.id, body: { reason: 'motivo' } }),
                    )
                ).body,
            ).code,
        ).toBe('NOTIFICATION_STATE_UNCERTAIN');
    }
    const list = (query: Record<string, string>) =>
        lambdaHandler(request('/admin/notification-reviews', 'GET', { key: 'test-key', query }));
    const first = JSON.parse((await list({ limit: '1' })).body);
    const second = JSON.parse((await list({ limit: '1', cursor: first.nextCursor })).body);
    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    expect(first.items[0].id).not.toBe(second.items[0].id);
    expect((await list({ cursor: 'invalid' })).statusCode).toBe(400);
    const resolve = (id: string, action: string) =>
        lambdaHandler(
            request('/admin/notification-reviews/{reviewId}/resolve', 'POST', {
                key: 'test-key',
                id,
                body: { action, resendVerified: true, justification: 'Verificado' },
            }),
        );
    const results = await Promise.all([resolve(first.items[0].id, 'complete'), resolve(first.items[0].id, 'complete')]);
    expect(results.some((result) => result.statusCode === 200)).toBe(true);
    expect(results.every((result) => result.statusCode === 200 || result.statusCode === 409)).toBe(true);
    expect((await resolve(first.items[0].id, 'complete')).statusCode).toBe(200);
    expect((await resolve(first.items[0].id, 'allow_retry')).statusCode).toBe(409);
    expect((await resolve(second.items[0].id, 'allow_retry')).statusCode).toBe(200);
});
