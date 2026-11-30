import { randomUUID } from 'crypto';
import {
    CreateTableCommand,
    DeleteTableCommand,
    DynamoDBClient,
    UpdateItemCommand,
    waitUntilTableExists,
    waitUntilTableNotExists,
} from '@aws-sdk/client-dynamodb';
import {
    createServiceOrder,
    getActiveServiceOrderId,
    getServiceOrder,
    ServiceOrderConcurrentCreationConflict,
    ServiceOrderReservationConflict,
} from '../../service-orders-store';

const client = new DynamoDBClient({
    region: 'us-east-1',
    endpoint: 'http://127.0.0.1:8000',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
});
const tableName = `silico-os-test-${randomUUID()}`;
let tableCreated = false;
const draft = {
    technicianCode: 'T1',
    clientCode: 'C1',
    date: '2026-11-30',
    referenceCode: 'AB30',
    status: 'rascunho' as const,
    openingTime: null,
    closingTime: null,
    intervals: [],
    text: null,
    cancellationReason: null,
    notificationState: 'none' as const,
    createdAt: '2026-11-30T12:00:00Z',
    updatedAt: '2026-11-30T12:00:00Z',
};

beforeAll(async () => {
    await client.send(
        new CreateTableCommand({
            TableName: tableName,
            BillingMode: 'PAY_PER_REQUEST',
            AttributeDefinitions: [
                { AttributeName: 'PK', AttributeType: 'S' },
                { AttributeName: 'SK', AttributeType: 'S' },
            ],
            KeySchema: [
                { AttributeName: 'PK', KeyType: 'HASH' },
                { AttributeName: 'SK', KeyType: 'RANGE' },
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
        client.destroy();
    }
});

it('permite apenas uma criação concorrente para a combinação e não deixa OS órfã', async () => {
    const candidates = Array.from({ length: 20 }, () => ({ ...draft, id: randomUUID() }));
    const results = await Promise.allSettled(candidates.map((order) => createServiceOrder(client, tableName, order)));
    const successes = results
        .map((result, index) => (result.status === 'fulfilled' ? index : -1))
        .filter((i) => i >= 0);
    expect(successes).toHaveLength(1);
    for (const result of results) {
        if (result.status === 'rejected') {
            expect(
                result.reason instanceof ServiceOrderReservationConflict ||
                    result.reason instanceof ServiceOrderConcurrentCreationConflict,
            ).toBe(true);
        }
    }
    const winner = candidates[successes[0]];
    expect(await getActiveServiceOrderId(client, tableName, draft.technicianCode, draft.clientCode, draft.date)).toBe(
        winner.id,
    );
    for (const order of candidates) {
        expect(await getServiceOrder(client, tableName, order.id)).toEqual(order.id === winner.id ? order : undefined);
        if (order.id !== winner.id) {
            await expect(createServiceOrder(client, tableName, order)).rejects.toBeInstanceOf(
                ServiceOrderReservationConflict,
            );
        }
    }
    await client.send(
        new UpdateItemCommand({
            TableName: tableName,
            Key: { PK: { S: `SO#${winner.id}` }, SK: { S: 'METADATA' } },
            UpdateExpression: 'SET #status = :status',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':status': { S: 'fechada' } },
        }),
    );
    await expect(createServiceOrder(client, tableName, { ...draft, id: randomUUID() })).rejects.toBeInstanceOf(
        ServiceOrderReservationConflict,
    );
});

it('permite combinações distintas e impede substituir uma OS pelo mesmo identificador', async () => {
    const first = { ...draft, id: randomUUID(), technicianCode: 'A#B', clientCode: 'C' };
    const second = { ...draft, id: randomUUID(), technicianCode: 'A', clientCode: 'B#C' };
    await Promise.all([createServiceOrder(client, tableName, first), createServiceOrder(client, tableName, second)]);
    const duplicateId = { ...draft, id: first.id, technicianCode: 'T2', clientCode: 'C2' };
    await expect(createServiceOrder(client, tableName, duplicateId)).rejects.not.toBeInstanceOf(
        ServiceOrderReservationConflict,
    );
    expect(await getActiveServiceOrderId(client, tableName, 'T2', 'C2', draft.date)).toBeUndefined();
    expect(await getServiceOrder(client, tableName, first.id)).toEqual(first);
});
