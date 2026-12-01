import { APIGatewayProxyEvent } from 'aws-lambda';
import {
    ConditionalCheckFailedException,
    GetItemCommand,
    PutItemCommand,
    QueryCommand,
} from '@aws-sdk/client-dynamodb';
import { handleRegistration } from '../../registrations';
import { AppConfig } from '../../config';

const mockSend = jest.fn();
jest.mock('@aws-sdk/client-dynamodb', () => {
    const sdk = jest.requireActual('@aws-sdk/client-dynamodb');
    return { ...sdk, DynamoDBClient: jest.fn().mockImplementation(() => ({ send: mockSend })) };
});

const config: AppConfig = {
    environment: 'local',
    region: 'us-east-1',
    dynamodbEndpoint: 'http://localhost:8000',
    tableName: 'test-table',
    resendApiKey: 'fake',
    resendFromEmail: 'test@example.com',
    corsAllowedOrigin: 'http://localhost:3000',
    localAdminApiKey: 'test',
};

function event(resource: string, method: string, extra: Partial<APIGatewayProxyEvent> = {}): APIGatewayProxyEvent {
    return { resource, httpMethod: method, ...extra } as APIGatewayProxyEvent;
}

describe('cadastros', () => {
    beforeEach(() => mockSend.mockReset());

    it('cria cliente com índice e condição de unicidade', async () => {
        mockSend.mockResolvedValue({});
        const client = { code: 'C1', name: 'Cliente', contact: 'Pessoa', email: 'c@example.com' };
        const result = await handleRegistration(event('/clients', 'POST', { body: JSON.stringify(client) }), config);
        expect(result).toEqual({ statusCode: 201, body: client });
        const command = mockSend.mock.calls[0][0] as PutItemCommand;
        expect(command.input).toMatchObject({
            ConditionExpression: 'attribute_not_exists(PK)',
            Item: { PK: { S: 'CLIENT#C1' }, GSI1PK: { S: 'CLIENTS' }, GSI1SK: { S: 'CLIENT#C1' } },
        });
    });

    it('retorna conflito ao tentar cadastrar código existente', async () => {
        mockSend.mockRejectedValue(new ConditionalCheckFailedException({ message: 'duplicate', $metadata: {} }));
        const body = JSON.stringify({ code: 'T1', name: 'Técnico', email: 't@example.com', prefix: 'AB' });
        expect(await handleRegistration(event('/technicians', 'POST', { body }), config)).toMatchObject({
            statusCode: 409,
            body: { code: 'CODE_ALREADY_EXISTS' },
        });
    });

    it('consulta técnico de forma consistente e retorna 404 quando ausente', async () => {
        mockSend
            .mockResolvedValueOnce({
                Item: { code: { S: 'T1' }, name: { S: 'Nome' }, email: { S: 't@example.com' }, prefix: { S: 'AB' } },
            })
            .mockResolvedValueOnce({});
        const request = event('/technicians/{code}', 'GET', { pathParameters: { code: 'T1' } });
        expect(await handleRegistration(request, config)).toMatchObject({
            statusCode: 200,
            body: { code: 'T1', prefix: 'AB' },
        });
        expect((mockSend.mock.calls[0][0] as GetItemCommand).input.ConsistentRead).toBe(true);
        expect(await handleRegistration(request, config)).toMatchObject({ statusCode: 404 });
    });

    it('retorna somente código e nome no resumo público de técnico', async () => {
        mockSend.mockResolvedValue({
            Item: { code: { S: 'T1' }, name: { S: 'Nome' }, email: { S: 't@example.com' }, prefix: { S: 'AB' } },
        });
        const request = event('/technicians/{code}/summary', 'GET', { pathParameters: { code: 'T1' } });
        expect(await handleRegistration(request, config)).toEqual({
            statusCode: 200,
            body: { code: 'T1', name: 'Nome' },
        });
        expect((mockSend.mock.calls[0][0] as GetItemCommand).input).toMatchObject({
            Key: { PK: { S: 'TECH#T1' }, SK: { S: 'PROFILE' } },
            ConsistentRead: true,
        });
    });

    it('retorna 404 para resumo de técnico inexistente e 500 em falha do banco', async () => {
        const request = event('/technicians/{code}/summary', 'GET', { pathParameters: { code: 'T1' } });
        mockSend.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('database unavailable'));
        expect(await handleRegistration(request, config)).toMatchObject({
            statusCode: 404,
            body: { code: 'NOT_FOUND' },
        });
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            expect(await handleRegistration(request, config)).toMatchObject({
                statusCode: 500,
                body: { code: 'INTERNAL_ERROR' },
            });
            expect(log).toHaveBeenCalled();
        } finally {
            log.mockRestore();
        }
    });

    it('pagina clientes sem expor contato ou e-mail', async () => {
        mockSend
            .mockResolvedValueOnce({
                Items: [{ code: { S: 'C1' }, name: { S: 'Cliente' }, email: { S: 'private@example.com' } }],
                LastEvaluatedKey: { PK: { S: 'CLIENT#C1' } },
            })
            .mockResolvedValueOnce({ Items: [] });
        const first = await handleRegistration(
            event('/clients', 'GET', { queryStringParameters: { limit: '1' } }),
            config,
        );
        expect(first?.body).toEqual({ items: [{ code: 'C1', name: 'Cliente' }], nextCursor: expect.any(String) });
        const cursor = (first?.body as { nextCursor: string }).nextCursor;
        const second = await handleRegistration(
            event('/clients', 'GET', { queryStringParameters: { cursor } }),
            config,
        );
        expect(second?.body).toEqual({ items: [], nextCursor: null });
        expect((mockSend.mock.calls[1][0] as QueryCommand).input.ExclusiveStartKey).toMatchObject({
            PK: { S: 'CLIENT#C1' },
            GSI1PK: { S: 'CLIENTS' },
        });
    });

    it('consulta e pagina técnicos pelo índice sem expor dados privados', async () => {
        mockSend
            .mockResolvedValueOnce({
                Items: [{ PK: { S: 'TECH#T1' }, SK: { S: 'PROFILE' }, code: { S: 'T1' }, name: { S: 'Nome' } }],
                LastEvaluatedKey: { PK: { S: 'TECH#T1' }, SK: { S: 'PROFILE' } },
            })
            .mockResolvedValueOnce({
                Items: [{ PK: { S: 'TECH#T2' }, SK: { S: 'PROFILE' }, code: { S: 'T2' }, name: { S: 'Outro' } }],
            });
        const first = await handleRegistration(
            event('/technicians', 'GET', { queryStringParameters: { limit: '1' } }),
            config,
        );
        expect(first?.body).toEqual({ items: [{ code: 'T1', name: 'Nome' }], nextCursor: expect.any(String) });
        const cursor = (first?.body as { nextCursor: string }).nextCursor;
        expect(Buffer.from(cursor, 'base64url').toString('utf8')).toBe('"T1"');
        expect(mockSend.mock.calls[0][0]).toBeInstanceOf(QueryCommand);
        expect((mockSend.mock.calls[0][0] as QueryCommand).input).toMatchObject({
            IndexName: 'GSIProfiles',
            KeyConditionExpression: '#sk = :profile AND begins_with(#pk, :prefix)',
            ExpressionAttributeValues: { ':profile': { S: 'PROFILE' }, ':prefix': { S: 'TECH#' } },
            Limit: 1,
        });
        const second = await handleRegistration(
            event('/technicians', 'GET', { queryStringParameters: { cursor } }),
            config,
        );
        expect((mockSend.mock.calls[1][0] as QueryCommand).input.ExclusiveStartKey).toEqual({
            PK: { S: 'TECH#T1' },
            SK: { S: 'PROFILE' },
        });
        expect(second?.body).toEqual({ items: [{ code: 'T2', name: 'Outro' }], nextCursor: null });
    });

    it.each([{ limit: '0' }, { limit: '101' }, { cursor: 'not-valid!' }])(
        'rejeita paginação inválida de técnicos',
        async (query) => {
            expect(
                await handleRegistration(event('/technicians', 'GET', { queryStringParameters: query }), config),
            ).toMatchObject({ statusCode: 400 });
            expect(mockSend).not.toHaveBeenCalled();
        },
    );

    it('sinaliza falha na consulta ao índice de técnicos', async () => {
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mockSend.mockRejectedValue(new Error('database unavailable'));
        try {
            expect(await handleRegistration(event('/technicians', 'GET'), config)).toMatchObject({
                statusCode: 500,
                body: { code: 'INTERNAL_ERROR' },
            });
            expect(log).toHaveBeenCalled();
        } finally {
            log.mockRestore();
        }
    });

    it.each([{ limit: '0' }, { limit: '101' }, { cursor: 'not-valid!' }])(
        'rejeita paginação inválida',
        async (query) => {
            expect(
                await handleRegistration(event('/clients', 'GET', { queryStringParameters: query }), config),
            ).toMatchObject({ statusCode: 400 });
            expect(mockSend).not.toHaveBeenCalled();
        },
    );

    it('rejeita corpo inválido antes de acessar o banco', async () => {
        expect(await handleRegistration(event('/clients', 'POST', { body: '{' }), config)).toMatchObject({
            statusCode: 400,
            body: { code: 'INVALID_REQUEST' },
        });
        expect(mockSend).not.toHaveBeenCalled();
    });

    it.each([
        ['/technicians', { code: 'A', name: 'Nome', email: 't@example.com', prefix: 'AB' }],
        ['/technicians', { code: 'ABCDE', name: 'Nome', email: 't@example.com', prefix: 'É😀' }],
        ['/clients', { code: 'A', name: 'Nome', email: 'c@example.com', contact: 'Pessoa' }],
        ['/clients', { code: 'ABCDE', name: 'Nome', email: 'c@example.com', contact: 'Pessoa' }],
    ])('aceita limites válidos no cadastro %s', async (resource, body) => {
        mockSend.mockResolvedValue({});
        expect(await handleRegistration(event(resource, 'POST', { body: JSON.stringify(body) }), config)).toEqual({
            statusCode: 201,
            body,
        });
    });

    it.each([
        ['/technicians', 'code', ''],
        ['/technicians', 'code', '      '],
        ['/technicians', 'code', 'ABCDEF'],
        ['/clients', 'code', ''],
        ['/clients', 'code', 'ABCDEF'],
        ['/technicians', 'prefix', 'A'],
        ['/technicians', 'prefix', 'ABC'],
        ['/technicians', 'prefix', '  '],
        ['/technicians', 'name', ' '],
        ['/technicians', 'email', 'invalid'],
        ['/clients', 'name', ''],
        ['/clients', 'email', ''],
        ['/clients', 'contact', ' '],
    ])('rejeita valor inválido em %s: %s', async (resource, field, value) => {
        const body =
            resource === '/technicians'
                ? { code: 'T1', name: 'Nome', email: 't@example.com', prefix: 'AB' }
                : { code: 'C1', name: 'Nome', email: 'c@example.com', contact: 'Pessoa' };
        expect(
            await handleRegistration(
                event(resource, 'POST', { body: JSON.stringify({ ...body, [field]: value }) }),
                config,
            ),
        ).toMatchObject({ statusCode: 400, body: { code: 'INVALID_REQUEST' } });
        expect(mockSend).not.toHaveBeenCalled();
    });

    it.each([
        ['/technicians', 'code'],
        ['/technicians', 'name'],
        ['/technicians', 'email'],
        ['/technicians', 'prefix'],
        ['/clients', 'code'],
        ['/clients', 'name'],
        ['/clients', 'email'],
        ['/clients', 'contact'],
    ])('rejeita campo obrigatório ausente ou nulo em %s: %s', async (resource, field) => {
        const body: Record<string, unknown> =
            resource === '/technicians'
                ? { code: 'T1', name: 'Nome', email: 't@example.com', prefix: 'AB' }
                : { code: 'C1', name: 'Nome', email: 'c@example.com', contact: 'Pessoa' };
        for (const value of [undefined, null, 123]) {
            const result = await handleRegistration(
                event(resource, 'POST', { body: JSON.stringify({ ...body, [field]: value }) }),
                config,
            );
            expect(result).toMatchObject({ statusCode: 400, body: { code: 'INVALID_REQUEST' } });
        }
        expect(mockSend).not.toHaveBeenCalled();
    });

    it.each(['/technicians/{code}', '/technicians/{code}/summary', '/clients/{code}'])(
        'rejeita código inválido na consulta %s antes de acessar o banco',
        async (resource) => {
            for (const code of ['', ' ', 'ABCDEF']) {
                expect(
                    await handleRegistration(event(resource, 'GET', { pathParameters: { code } }), config),
                ).toMatchObject({ statusCode: 400, body: { code: 'INVALID_REQUEST' } });
            }
            expect(mockSend).not.toHaveBeenCalled();
        },
    );

    it('retorna erro explícito em falha inesperada do banco', async () => {
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mockSend.mockRejectedValue(new Error('database unavailable'));
        try {
            expect(await handleRegistration(event('/clients', 'GET'), config)).toMatchObject({
                statusCode: 500,
                body: { code: 'INTERNAL_ERROR' },
            });
            expect(log).toHaveBeenCalled();
        } finally {
            log.mockRestore();
        }
    });
});
