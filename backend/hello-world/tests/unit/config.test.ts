import { describe, expect, it } from '@jest/globals';
import { loadConfig } from '../../config';

const local = {
    APP_ENV: 'local',
    AWS_REGION: 'us-east-2',
    DYNAMODB_TABLE_NAME: 'silico-os-local',
    DYNAMODB_ENDPOINT: 'http://host.docker.internal:8000',
    RESEND_API_KEY: 'test-key',
    RESEND_FROM_EMAIL: 'noreply@example.com',
    CORS_ALLOWED_ORIGIN: 'http://localhost:3000',
    LOCAL_ADMIN_API_KEY: 'test-admin-key',
};

describe('configuração da API', () => {
    it('aceita configuração local completa', () => {
        expect(loadConfig(local)).toMatchObject({
            environment: 'local',
            dynamodbEndpoint: 'http://host.docker.internal:8000',
            corsAllowedOrigin: 'http://localhost:3000',
        });
    });

    it.each([
        'APP_ENV',
        'AWS_REGION',
        'DYNAMODB_TABLE_NAME',
        'RESEND_API_KEY',
        'RESEND_FROM_EMAIL',
        'CORS_ALLOWED_ORIGIN',
        'DYNAMODB_ENDPOINT',
        'LOCAL_ADMIN_API_KEY',
    ])('rejeita %s ausente no ambiente local', (name) => {
        expect(() => loadConfig({ ...local, [name]: '' })).toThrow(name);
    });

    it('aceita produção sem endpoint local ou chave administrativa local', () => {
        const config = loadConfig({
            ...local,
            APP_ENV: 'production',
            DYNAMODB_ENDPOINT: '',
            LOCAL_ADMIN_API_KEY: '',
            CORS_ALLOWED_ORIGIN: 'https://app.example.com',
        });
        expect(config.environment).toBe('production');
        expect(config.dynamodbEndpoint).toBeUndefined();
        expect(config.localAdminApiKey).toBeUndefined();
    });

    it('rejeita endpoint configurado em produção', () => {
        expect(() =>
            loadConfig({ ...local, APP_ENV: 'production', CORS_ALLOWED_ORIGIN: 'https://app.example.com' }),
        ).toThrow('DYNAMODB_ENDPOINT');
    });

    it.each([
        { APP_ENV: 'other' },
        { DYNAMODB_TABLE_NAME: 'invalid table' },
        { DYNAMODB_ENDPOINT: 'not-a-url' },
        { RESEND_FROM_EMAIL: 'invalid-email' },
        { CORS_ALLOWED_ORIGIN: 'http://localhost:3000/path' },
        { APP_ENV: 'production', DYNAMODB_ENDPOINT: '', CORS_ALLOWED_ORIGIN: 'http://example.com' },
    ])('rejeita configuração inválida: %p', (overrides) => {
        expect(() => loadConfig({ ...local, ...overrides })).toThrow();
    });

    it('não expõe valores inválidos em mensagens de erro', () => {
        expect(() => loadConfig({ ...local, DYNAMODB_ENDPOINT: 'sensitive-value' })).toThrow(
            'URL inválida na variável DYNAMODB_ENDPOINT',
        );
    });
});
