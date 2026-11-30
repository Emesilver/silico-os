interface CommonConfig {
    region: string;
    tableName: string;
    resendApiKey: string;
    resendFromEmail: string;
    corsAllowedOrigin: string;
}

export type AppConfig = CommonConfig &
    (
        | { environment: 'local'; dynamodbEndpoint: string; localAdminApiKey: string }
        | { environment: 'production'; dynamodbEndpoint?: undefined; localAdminApiKey?: undefined }
    );

function required(env: NodeJS.ProcessEnv, name: string): string {
    const value = env[name]?.trim();
    if (!value) {
        throw new Error(`Variável de ambiente obrigatória: ${name}`);
    }
    return value;
}

function parseHttpUrl(value: string, name: string): URL {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new Error(`URL inválida na variável ${name}`);
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error(`URL inválida na variável ${name}`);
    }
    return url;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
    const environment = required(env, 'APP_ENV');
    if (environment !== 'local' && environment !== 'production') {
        throw new Error('APP_ENV deve ser local ou production');
    }

    const region = required(env, 'AWS_REGION');
    const tableName = required(env, 'DYNAMODB_TABLE_NAME');
    if (!/^[a-zA-Z0-9_.-]{3,255}$/.test(tableName)) {
        throw new Error('DYNAMODB_TABLE_NAME inválido');
    }

    const resendApiKey = required(env, 'RESEND_API_KEY');
    const resendFromEmail = required(env, 'RESEND_FROM_EMAIL');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resendFromEmail)) {
        throw new Error('RESEND_FROM_EMAIL inválido');
    }

    const origin = parseHttpUrl(required(env, 'CORS_ALLOWED_ORIGIN'), 'CORS_ALLOWED_ORIGIN');
    if (origin.pathname !== '/' || (environment === 'production' && origin.protocol !== 'https:')) {
        throw new Error('CORS_ALLOWED_ORIGIN deve ser uma origem válida; em produção deve usar HTTPS');
    }

    const common = {
        region,
        tableName,
        resendApiKey,
        resendFromEmail,
        corsAllowedOrigin: origin.origin,
    };
    if (environment === 'local') {
        const dynamodbEndpoint = required(env, 'DYNAMODB_ENDPOINT');
        parseHttpUrl(dynamodbEndpoint, 'DYNAMODB_ENDPOINT');
        return { ...common, environment, dynamodbEndpoint, localAdminApiKey: required(env, 'LOCAL_ADMIN_API_KEY') };
    }
    if (env.DYNAMODB_ENDPOINT?.trim()) {
        throw new Error('DYNAMODB_ENDPOINT não deve ser configurado em produção');
    }
    return { ...common, environment };
}
