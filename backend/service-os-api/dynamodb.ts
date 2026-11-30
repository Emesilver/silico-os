import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { AppConfig } from './config';

export function createDynamoDbClient(config: AppConfig): DynamoDBClient {
    return new DynamoDBClient({
        region: config.region,
        ...(config.environment === 'local' ? { endpoint: config.dynamodbEndpoint } : {}),
    });
}
