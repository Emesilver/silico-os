import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { isLocalRequestAllowed } from './api-security';
import { loadConfig } from './config';
import { handleRegistration } from './registrations';

/**
 *
 * Event doc: https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html#api-gateway-simple-proxy-for-lambda-input-format
 * @param {Object} event - API Gateway Lambda Proxy Input Format
 *
 * Return doc: https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html
 * @returns {Object} object - API Gateway Lambda Proxy Output Format
 *
 */

export const lambdaHandler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const config = loadConfig();
    const headers = {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': config.corsAllowedOrigin,
        Vary: 'Origin',
    };
    if (config.environment === 'local' && !isLocalRequestAllowed(event, config.localAdminApiKey)) {
        return {
            statusCode: 403,
            headers,
            body: JSON.stringify({ code: 'INVALID_API_KEY', message: 'API key ausente ou inválida.' }),
        };
    }
    const registration = await handleRegistration(event, config);
    if (registration) {
        return { statusCode: registration.statusCode, headers, body: JSON.stringify(registration.body) };
    }
    if (event.resource !== '/hello' || event.httpMethod.toUpperCase() !== 'GET') {
        return {
            statusCode: 404,
            headers,
            body: JSON.stringify({ code: 'NOT_FOUND', message: 'Recurso não encontrado.' }),
        };
    }
    try {
        return {
            statusCode: 200,
            headers,
            body: JSON.stringify({
                message: 'hello world',
            }),
        };
    } catch (err) {
        console.log(err);
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({
                message: 'some error happened',
            }),
        };
    }
};
