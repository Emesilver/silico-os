import { timingSafeEqual } from 'crypto';
import { APIGatewayProxyEvent } from 'aws-lambda';

const publicRoutes: Readonly<Record<string, readonly string[]>> = {
    '/clients': ['GET'],
    '/technicians': ['GET'],
    '/technicians/{code}/summary': ['GET'],
    '/service-orders': ['GET', 'PUT'],
    '/service-orders/{id}': ['GET'],
    '/service-orders/{id}/close': ['POST'],
    '/service-orders/{id}/cancel': ['POST'],
};

function getApiKey(event: APIGatewayProxyEvent): string | undefined {
    const multiValues = Object.entries(event.multiValueHeaders || {})
        .filter(([name]) => name.toLowerCase() === 'x-api-key')
        .flatMap(([, values]) => values ?? []);
    if (multiValues.length > 0) {
        return multiValues.length === 1 ? multiValues[0] : undefined;
    }

    const values = Object.entries(event.headers || {})
        .filter(([name]) => name.toLowerCase() === 'x-api-key')
        .map(([, value]) => value);
    return values.length === 1 ? values[0] : undefined;
}

export function isLocalRequestAllowed(event: APIGatewayProxyEvent, expectedKey: string): boolean {
    if (publicRoutes[event.resource]?.includes(event.httpMethod.toUpperCase())) {
        return true;
    }

    const key = getApiKey(event);
    if (!key) {
        return false;
    }
    const received = Buffer.from(key);
    const expected = Buffer.from(expectedKey);
    return received.length === expected.length && timingSafeEqual(received, expected);
}
