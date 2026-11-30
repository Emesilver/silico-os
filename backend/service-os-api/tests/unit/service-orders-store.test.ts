import {
    DynamoDBClient,
    GetItemCommand,
    TransactionCanceledException,
    TransactWriteItemsCommand,
} from '@aws-sdk/client-dynamodb';
import {
    createServiceOrder,
    getActiveServiceOrderId,
    getServiceOrder,
    ServiceOrderConcurrentCreationConflict,
    ServiceOrderReservationConflict,
} from '../../service-orders-store';

const mockSend = jest.fn();
jest.mock('@aws-sdk/client-dynamodb', () => {
    const sdk = jest.requireActual('@aws-sdk/client-dynamodb');
    return { ...sdk, DynamoDBClient: jest.fn().mockImplementation(() => ({ send: mockSend })) };
});

const client = new DynamoDBClient({});
const order = {
    id: 'order-1',
    technicianCode: 'T1',
    clientCode: 'C1',
    date: '2026-11-30',
    referenceCode: 'AB30',
    status: 'rascunho' as const,
    openingTime: '10:00',
    closingTime: null,
    intervals: [{ start: '11:00', end: null }, {}],
    text: null,
    cancellationReason: null,
    notificationState: 'none' as const,
    createdAt: '2026-11-30T12:00:00Z',
    updatedAt: '2026-11-30T12:00:00Z',
};

describe('persistência de OS e reserva', () => {
    beforeEach(() => mockSend.mockReset());

    it('cria OS e reserva condicionalmente na mesma transação com índices', async () => {
        mockSend.mockResolvedValue({});
        await createServiceOrder(client, 'test-table', order);
        const command = mockSend.mock.calls[0][0] as TransactWriteItemsCommand;
        const writes = command.input.TransactItems;
        expect(writes).toHaveLength(2);
        expect(writes?.[0].Put).toMatchObject({
            TableName: 'test-table',
            ConditionExpression: 'attribute_not_exists(PK)',
            Item: {
                PK: { S: 'SO#order-1' },
                GSI1PK: { S: 'TECH#T1' },
                GSI2PK: { S: 'CLIENT#C1' },
                GSI3PK: { S: 'TECH#T1#CLIENT#C1' },
                GSIMonthPK: { S: 'MONTH#2026-11' },
            },
        });
        expect(writes?.[1].Put).toMatchObject({
            ConditionExpression: 'attribute_not_exists(PK)',
            Item: { PK: { S: 'ACTIVE#T1#C1#2026-11-30' }, serviceOrderId: { S: 'order-1' } },
        });
    });

    it('lê OS de forma consistente preservando valores nulos e intervalos incompletos', async () => {
        mockSend.mockResolvedValueOnce({});
        await createServiceOrder(client, 'test-table', order);
        const command = mockSend.mock.calls[0][0] as TransactWriteItemsCommand;
        mockSend.mockResolvedValueOnce({ Item: command.input.TransactItems?.[0].Put?.Item });
        expect(await getServiceOrder(client, 'test-table', order.id)).toEqual(order);
        expect((mockSend.mock.calls[1][0] as GetItemCommand).input).toMatchObject({
            Key: { PK: { S: 'SO#order-1' }, SK: { S: 'METADATA' } },
            ConsistentRead: true,
        });
    });

    it('distingue combinações de códigos com separadores e lê reserva consistentemente', async () => {
        mockSend
            .mockResolvedValueOnce({})
            .mockResolvedValueOnce({})
            .mockResolvedValueOnce({
                Item: { serviceOrderId: { S: 'order-1' } },
            });
        await createServiceOrder(client, 'test-table', { ...order, technicianCode: 'A#B', clientCode: 'C' });
        await createServiceOrder(client, 'test-table', {
            ...order,
            id: 'order-2',
            technicianCode: 'A',
            clientCode: 'B#C',
        });
        const first = mockSend.mock.calls[0][0] as TransactWriteItemsCommand;
        const second = mockSend.mock.calls[1][0] as TransactWriteItemsCommand;
        expect(first.input.TransactItems?.[1].Put?.Item?.PK).toEqual({ S: 'ACTIVE#A%23B#C#2026-11-30' });
        expect(second.input.TransactItems?.[1].Put?.Item?.PK).toEqual({ S: 'ACTIVE#A#B%23C#2026-11-30' });
        expect(await getActiveServiceOrderId(client, 'test-table', 'A#B', 'C', order.date)).toBe('order-1');
        expect((mockSend.mock.calls[2][0] as GetItemCommand).input).toMatchObject({
            ConsistentRead: true,
            Key: { PK: { S: 'ACTIVE#A%23B#C#2026-11-30' } },
        });
    });

    it('propaga falhas da transação e rejeita registros persistidos inválidos', async () => {
        mockSend.mockRejectedValueOnce(new Error('transaction failed'));
        await expect(createServiceOrder(client, 'test-table', order)).rejects.toThrow('transaction failed');
        mockSend.mockResolvedValueOnce({ Item: {} });
        await expect(getServiceOrder(client, 'test-table', order.id)).rejects.toThrow('Atributo DynamoDB inválido');
    });

    it('identifica conflito da reserva sem mascarar outras falhas da transação', async () => {
        const conflict = new TransactionCanceledException({
            message: 'condition failed',
            $metadata: {},
            CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
        });
        const duplicateId = new TransactionCanceledException({
            message: 'duplicate id',
            $metadata: {},
            CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
        });
        const concurrent = new TransactionCanceledException({
            message: 'transaction conflict',
            $metadata: {},
            CancellationReasons: [{ Code: 'None' }, { Code: 'TransactionConflict' }],
        });
        mockSend.mockRejectedValueOnce(conflict).mockRejectedValueOnce(concurrent).mockRejectedValueOnce(duplicateId);
        await expect(createServiceOrder(client, 'test-table', order)).rejects.toBeInstanceOf(
            ServiceOrderReservationConflict,
        );
        await expect(createServiceOrder(client, 'test-table', order)).rejects.toBeInstanceOf(
            ServiceOrderConcurrentCreationConflict,
        );
        await expect(createServiceOrder(client, 'test-table', order)).rejects.toBe(duplicateId);
    });
});
