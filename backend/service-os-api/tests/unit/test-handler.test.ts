import { APIGatewayProxyEvent } from 'aws-lambda';
import { lambdaHandler } from '../../app';
import * as registrations from '../../registrations';
import { afterEach, beforeEach, expect, describe, it, jest } from '@jest/globals';

describe('Unit test for app handler', function () {
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = {
            ...originalEnv,
            APP_ENV: 'local',
            AWS_REGION: 'us-east-2',
            DYNAMODB_TABLE_NAME: 'silico-os-local',
            DYNAMODB_ENDPOINT: 'http://host.docker.internal:8000',
            RESEND_API_KEY: 'test-key',
            RESEND_FROM_EMAIL: 'noreply@example.com',
            CORS_ALLOWED_ORIGIN: 'http://localhost:3000',
            LOCAL_ADMIN_API_KEY: 'test-admin-key',
        };
    });

    afterEach(() => {
        process.env = originalEnv;
        jest.restoreAllMocks();
    });

    const event: APIGatewayProxyEvent = {
        httpMethod: 'get',
        body: '',
        headers: {},
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: {},
        path: '/hello',
        pathParameters: {},
        queryStringParameters: {},
        requestContext: {
            accountId: '123456789012',
            apiId: '1234',
            authorizer: {},
            httpMethod: 'get',
            identity: {
                accessKey: '',
                accountId: '',
                apiKey: '',
                apiKeyId: '',
                caller: '',
                clientCert: {
                    clientCertPem: '',
                    issuerDN: '',
                    serialNumber: '',
                    subjectDN: '',
                    validity: { notAfter: '', notBefore: '' },
                },
                cognitoAuthenticationProvider: '',
                cognitoAuthenticationType: '',
                cognitoIdentityId: '',
                cognitoIdentityPoolId: '',
                principalOrgId: '',
                sourceIp: '',
                user: '',
                userAgent: '',
                userArn: '',
            },
            path: '/hello',
            protocol: 'HTTP/1.1',
            requestId: 'c6af9ac6-7b61-11e6-9a41-93e8deadbeef',
            requestTimeEpoch: 1428582896000,
            resourceId: '123456',
            resourcePath: '/hello',
            stage: 'dev',
        },
        resource: '/hello',
        stageVariables: {},
    };

    it.each([
        ['POST', '/technicians'],
        ['GET', '/technicians/{code}'],
        ['POST', '/clients'],
        ['GET', '/clients/{code}'],
        ['GET', '/admin/notification-reviews'],
        ['GET', '/admin/notification-reviews/{reviewId}'],
        ['POST', '/admin/notification-reviews/{reviewId}/resolve'],
        ['POST', '/future-route'],
    ])('rejeita %s %s local sem API key', async (httpMethod, resource) => {
        const result = await lambdaHandler({ ...event, httpMethod, resource });
        expect(result.statusCode).toBe(403);
        expect(JSON.parse(result.body)).toMatchObject({ code: 'INVALID_API_KEY' });
        expect(result.headers?.['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
    });

    it.each([
        ['POST', '/technicians'],
        ['GET', '/technicians/{code}'],
        ['POST', '/clients'],
        ['GET', '/clients/{code}'],
    ])('exige API key válida em %s %s', async (httpMethod, resource) => {
        const handle = jest.spyOn(registrations, 'handleRegistration').mockResolvedValue({
            statusCode: 200,
            body: { success: true },
        });
        for (const headers of [{}, { 'X-API-Key': 'wrong-key' }]) {
            const result = await lambdaHandler({ ...event, httpMethod, resource, headers });
            expect(result.statusCode).toBe(403);
            expect(JSON.parse(result.body)).toEqual({
                code: 'INVALID_API_KEY',
                message: 'API key ausente ou inválida.',
            });
        }
        expect(handle).not.toHaveBeenCalled();
        const result = await lambdaHandler({
            ...event,
            httpMethod,
            resource,
            headers: { 'X-Api-Key': 'test-admin-key' },
        });
        expect(result.statusCode).toBe(200);
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('rejeita API key duplicada', async () => {
        const result = await lambdaHandler({
            ...event,
            httpMethod: 'POST',
            resource: '/technicians',
            headers: { 'x-api-key': 'test-admin-key' },
            multiValueHeaders: { 'x-api-key': ['test-admin-key', 'other'] },
        });
        expect(result.statusCode).toBe(403);
    });

    it('permite listagem pública de clientes sem API key', async () => {
        const handle = jest.spyOn(registrations, 'handleRegistration').mockResolvedValue({
            statusCode: 200,
            body: { items: [], nextCursor: null },
        });
        const result = await lambdaHandler({ ...event, httpMethod: 'GET', resource: '/clients' });
        expect(result.statusCode).toBe(200);
        expect(JSON.parse(result.body)).toEqual({ items: [], nextCursor: null });
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('permite consulta pública do resumo de técnico sem API key', async () => {
        const handle = jest.spyOn(registrations, 'handleRegistration').mockResolvedValue({
            statusCode: 200,
            body: { code: 'T1', name: 'Técnico' },
        });
        const result = await lambdaHandler({ ...event, httpMethod: 'GET', resource: '/technicians/{code}/summary' });
        expect(result.statusCode).toBe(200);
        expect(JSON.parse(result.body)).toEqual({ code: 'T1', name: 'Técnico' });
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('permite listagem pública de técnicos sem API key', async () => {
        const handle = jest.spyOn(registrations, 'handleRegistration').mockResolvedValue({
            statusCode: 200,
            body: { items: [], nextCursor: null },
        });
        const result = await lambdaHandler({ ...event, httpMethod: 'GET', resource: '/technicians' });
        expect(result.statusCode).toBe(200);
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['POST', '/service-orders/{id}/close'],
        ['POST', '/service-orders/{id}/cancel'],
    ])('permite rota pública %s %s sem API key', async (httpMethod, resource) => {
        const result = await lambdaHandler({ ...event, httpMethod, resource });
        expect(result.statusCode).toBe(400);
        expect(JSON.parse(result.body).code).toBe('INVALID_REQUEST');
    });

    it.each([
        ['GET', '/service-orders'],
        ['PUT', '/service-orders'],
        ['GET', '/service-orders/{id}'],
    ])('valida rota pública %s %s sem exigir API key', async (httpMethod, resource) => {
        const result = await lambdaHandler({ ...event, httpMethod, resource });
        expect(result.statusCode).toBe(400);
        expect(JSON.parse(result.body).code).toBe('INVALID_REQUEST');
    });

    it('rejeita a invocação quando falta configuração obrigatória', async () => {
        delete process.env.RESEND_API_KEY;
        await expect(lambdaHandler(event)).rejects.toThrow('RESEND_API_KEY');
    });
});
