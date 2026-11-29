import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { lambdaHandler } from '../../app';
import { afterEach, beforeEach, expect, describe, it } from '@jest/globals';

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

    it('verifies successful response', async () => {
        const result: APIGatewayProxyResult = await lambdaHandler(event);

        expect(result.statusCode).toEqual(200);
        expect(result.headers).toMatchObject({
            'Access-Control-Allow-Origin': 'http://localhost:3000',
            Vary: 'Origin',
        });
        expect(result.body).toEqual(
            JSON.stringify({
                message: 'hello world',
            }),
        );
    });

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
        { headers: { 'X-API-Key': 'wrong-key' }, multiValueHeaders: {} },
        { headers: { 'x-api-key': 'test-admin-key' }, multiValueHeaders: { 'x-api-key': ['test-admin-key', 'other'] } },
    ])('rejeita API key inválida ou duplicada', async ({ headers, multiValueHeaders }) => {
        const result = await lambdaHandler({
            ...event,
            httpMethod: 'POST',
            resource: '/technicians',
            headers,
            multiValueHeaders,
        });
        expect(result.statusCode).toBe(403);
    });

    it('permite rota administrativa com API key local válida', async () => {
        const result = await lambdaHandler({
            ...event,
            httpMethod: 'POST',
            resource: '/technicians',
            headers: { 'X-Api-Key': 'test-admin-key' },
        });
        expect(result.statusCode).toBe(404);
    });

    it.each([
        ['GET', '/clients'],
        ['GET', '/service-orders'],
        ['PUT', '/service-orders'],
        ['GET', '/service-orders/{id}'],
        ['POST', '/service-orders/{id}/close'],
        ['POST', '/service-orders/{id}/cancel'],
    ])('permite rota pública %s %s sem API key', async (httpMethod, resource) => {
        const result = await lambdaHandler({ ...event, httpMethod, resource });
        expect(result.statusCode).toBe(404);
    });

    it('rejeita a invocação quando falta configuração obrigatória', async () => {
        delete process.env.RESEND_API_KEY;
        await expect(lambdaHandler(event)).rejects.toThrow('RESEND_API_KEY');
    });
});
