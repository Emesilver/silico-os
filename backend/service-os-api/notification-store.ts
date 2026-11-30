import { randomUUID } from 'crypto';
import {
    AttributeValue,
    DynamoDBClient,
    GetItemCommand,
    QueryCommand,
    TransactWriteItemsCommand,
    UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { readOrder, reservationKey, ServiceOrder } from './service-orders-store';

type Item = Record<string, AttributeValue>;
// Must exceed the Lambda timeout, so an expired attempt cannot still be sending.
const attemptLifetimeMs = 60_000;
export type Operation = 'close' | 'cancel';
export type Action = 'complete' | 'allow_retry';
export interface Attempt {
    id: string;
    order: ServiceOrder;
    operation: Operation;
    createdAt: string;
    closingTime: string | null;
    cancellationReason: string | null;
}
export interface Review {
    id: string;
    state: 'pending';
    serviceOrderId: string;
    operation: Operation;
    originalStatus: 'rascunho' | 'fechada';
    createdAt: string;
    resendMessageId: string | null;
    closingTime: string | null;
    cancellationReason: string | null;
}
export interface Resolution {
    id: string;
    state: 'resolved';
    serviceOrderId: string;
    operation: Operation;
    action: Action;
    resendVerified: true;
    justification: string;
    resultingStatus: ServiceOrder['status'];
    resolvedAt: string;
}

function key(id: string): Item {
    return { PK: { S: `SO#${id}` }, SK: { S: 'METADATA' } };
}
function reviewKey(id: string): Item {
    return { PK: { S: `REVIEW#${id}` }, SK: { S: 'METADATA' } };
}
function string(item: Item, name: string): string {
    const value = item[name]?.S;
    if (typeof value !== 'string') throw new Error(`Atributo DynamoDB inválido: ${name}`);
    return value;
}
function decodeReview(item: Item): Review | Resolution {
    const data: unknown = JSON.parse(string(item, 'data'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Revisão inválida');
    const fields = Object.fromEntries(Object.entries(data));
    if (
        typeof fields.id !== 'string' ||
        typeof fields.serviceOrderId !== 'string' ||
        (fields.operation !== 'close' && fields.operation !== 'cancel')
    )
        throw new Error('Revisão inválida');
    if (fields.state === 'pending') {
        if (
            (fields.originalStatus !== 'rascunho' && fields.originalStatus !== 'fechada') ||
            typeof fields.createdAt !== 'string' ||
            !(typeof fields.resendMessageId === 'string' || fields.resendMessageId === null) ||
            !(typeof fields.closingTime === 'string' || fields.closingTime === null) ||
            !(typeof fields.cancellationReason === 'string' || fields.cancellationReason === null)
        )
            throw new Error('Revisão pendente inválida');
        return {
            id: fields.id,
            state: 'pending',
            serviceOrderId: fields.serviceOrderId,
            operation: fields.operation,
            originalStatus: fields.originalStatus,
            createdAt: fields.createdAt,
            resendMessageId: fields.resendMessageId,
            closingTime: fields.closingTime,
            cancellationReason: fields.cancellationReason,
        };
    }
    if (
        fields.state !== 'resolved' ||
        (fields.action !== 'complete' && fields.action !== 'allow_retry') ||
        fields.resendVerified !== true ||
        typeof fields.justification !== 'string' ||
        !['rascunho', 'fechada', 'cancelada'].includes(fields.resultingStatus) ||
        typeof fields.resolvedAt !== 'string'
    )
        throw new Error('Resolução inválida');
    return {
        id: fields.id,
        state: 'resolved',
        serviceOrderId: fields.serviceOrderId,
        operation: fields.operation,
        action: fields.action,
        resendVerified: true,
        justification: fields.justification,
        resultingStatus: fields.resultingStatus,
        resolvedAt: fields.resolvedAt,
    };
}

export async function snapshot(client: DynamoDBClient, tableName: string, id: string): Promise<Item | undefined> {
    const result = await client.send(new GetItemCommand({ TableName: tableName, Key: key(id), ConsistentRead: true }));
    return result.Item;
}

export async function beginAttempt(
    client: DynamoDBClient,
    tableName: string,
    item: Item,
    operation: Operation,
    value: string,
): Promise<Attempt> {
    const order = readOrder(item);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const names: Record<string, string> = {
        '#state': 'notificationState',
        '#status': 'status',
        '#revision': 'revision',
        '#updated': 'updatedAt',
        '#attempt': 'attemptId',
        '#expires': 'attemptExpiresAt',
        '#operation': 'attemptOperation',
        '#started': 'attemptStartedAt',
        '#original': 'attemptOriginalStatus',
        '#reason': 'attemptCancellationReason',
    };
    const values: Item = {
        ':progress': { S: 'in_progress' },
        ':none': { S: 'none' },
        ':unknown': { S: 'result_unknown' },
        ':status': { S: order.status },
        ':revision': { S: randomUUID() },
        ':updated': { S: createdAt },
        ':attempt': { S: id },
        ':expires': { S: new Date(Date.now() + attemptLifetimeMs).toISOString() },
        ':operation': { S: operation },
        ':started': { S: createdAt },
        ':original': { S: order.status },
        ':reason': operation === 'cancel' ? { S: value } : { NULL: true },
    };
    const revision = item.revision?.S;
    let condition = '#status = :status AND (#state = :none OR #state = :unknown) AND ';
    if (revision) {
        condition += '#revision = :oldRevision';
        values[':oldRevision'] = { S: revision };
    } else {
        condition += 'attribute_not_exists(#revision)';
    }
    let update =
        'SET #state = :progress, #revision = :revision, #updated = :updated, #attempt = :attempt, #expires = :expires, #operation = :operation, #started = :started, #original = :original, #reason = :reason';
    if (operation === 'close') {
        names['#closing'] = 'closingTime';
        values[':closing'] = { S: value };
        update += ', #closing = :closing';
    }
    const result = await client.send(
        new UpdateItemCommand({
            TableName: tableName,
            Key: key(order.id),
            UpdateExpression: update,
            ConditionExpression: condition,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: values,
            ReturnValues: 'ALL_NEW',
        }),
    );
    if (!result.Attributes) throw new Error('Operação de notificação sem resultado');
    return {
        id,
        order: readOrder(result.Attributes),
        operation,
        createdAt,
        closingTime: operation === 'close' ? value : null,
        cancellationReason: operation === 'cancel' ? value : null,
    };
}

export async function releaseAttempt(
    client: DynamoDBClient,
    tableName: string,
    attempt: Attempt,
    state: 'none' | 'result_unknown',
): Promise<void> {
    await client.send(
        new UpdateItemCommand({
            TableName: tableName,
            Key: key(attempt.order.id),
            UpdateExpression: 'SET #state = :state, #revision = :revision, #updated = :updated',
            ConditionExpression: '#state = :progress AND #attempt = :attempt',
            ExpressionAttributeNames: {
                '#state': 'notificationState',
                '#attempt': 'attemptId',
                '#revision': 'revision',
                '#updated': 'updatedAt',
            },
            ExpressionAttributeValues: {
                ':state': { S: state },
                ':progress': { S: 'in_progress' },
                ':attempt': { S: attempt.id },
                ':revision': { S: randomUUID() },
                ':updated': { S: new Date().toISOString() },
            },
        }),
    );
}

export async function completeAttempt(client: DynamoDBClient, tableName: string, attempt: Attempt): Promise<void> {
    const cancel = attempt.operation === 'cancel';
    if (cancel && attempt.cancellationReason === null) throw new Error('Motivo de cancelamento ausente');
    const now = new Date().toISOString();
    await client.send(
        new TransactWriteItemsCommand({
            TransactItems: [
                {
                    Update: {
                        TableName: tableName,
                        Key: key(attempt.order.id),
                        UpdateExpression: `SET #state = :none, #status = :status, #revision = :revision, #updated = :updated${
                            cancel ? ', #reason = :reason' : ''
                        }`,
                        ConditionExpression: '#state = :progress AND #attempt = :attempt AND #status = :original',
                        ExpressionAttributeNames: {
                            '#state': 'notificationState',
                            '#status': 'status',
                            '#attempt': 'attemptId',
                            '#revision': 'revision',
                            '#updated': 'updatedAt',
                            ...(cancel ? { '#reason': 'cancellationReason' } : {}),
                        },
                        ExpressionAttributeValues: {
                            ':none': { S: 'none' },
                            ':progress': { S: 'in_progress' },
                            ':attempt': { S: attempt.id },
                            ':status': { S: cancel ? 'cancelada' : 'fechada' },
                            ':original': { S: attempt.order.status },
                            ':revision': { S: randomUUID() },
                            ':updated': { S: now },
                            ...(cancel && attempt.cancellationReason !== null
                                ? { ':reason': { S: attempt.cancellationReason } }
                                : {}),
                        },
                    },
                },
                ...(cancel
                    ? [
                          {
                              Delete: {
                                  TableName: tableName,
                                  Key: reservationKey(
                                      attempt.order.technicianCode,
                                      attempt.order.clientCode,
                                      attempt.order.date,
                                  ),
                                  ConditionExpression: 'serviceOrderId = :id',
                                  ExpressionAttributeValues: { ':id': { S: attempt.order.id } },
                              },
                          },
                      ]
                    : []),
            ],
        }),
    );
}

export async function requireReview(
    client: DynamoDBClient,
    tableName: string,
    attempt: Attempt,
    resendMessageId: string | null,
): Promise<void> {
    if (attempt.order.status === 'cancelada') throw new Error('Status original inválido');
    const review: Review = {
        id: attempt.id,
        state: 'pending',
        serviceOrderId: attempt.order.id,
        operation: attempt.operation,
        originalStatus: attempt.order.status,
        createdAt: attempt.createdAt,
        resendMessageId,
        closingTime: attempt.closingTime,
        cancellationReason: attempt.cancellationReason,
    };
    await client.send(
        new TransactWriteItemsCommand({
            TransactItems: [
                {
                    Update: {
                        TableName: tableName,
                        Key: key(attempt.order.id),
                        UpdateExpression: 'SET #state = :review, #revision = :revision, #updated = :updated',
                        ConditionExpression: '#state = :progress AND #attempt = :attempt',
                        ExpressionAttributeNames: {
                            '#state': 'notificationState',
                            '#attempt': 'attemptId',
                            '#revision': 'revision',
                            '#updated': 'updatedAt',
                        },
                        ExpressionAttributeValues: {
                            ':review': { S: 'manual_review_required' },
                            ':progress': { S: 'in_progress' },
                            ':attempt': { S: attempt.id },
                            ':revision': { S: randomUUID() },
                            ':updated': { S: new Date().toISOString() },
                        },
                    },
                },
                {
                    Put: {
                        TableName: tableName,
                        Item: {
                            ...reviewKey(review.id),
                            GSI1PK: { S: 'REVIEW#PENDING' },
                            GSI1SK: { S: `REVIEW#${review.id}` },
                            data: { S: JSON.stringify(review) },
                            state: { S: 'pending' },
                        },
                        ConditionExpression: 'attribute_not_exists(PK)',
                    },
                },
            ],
        }),
    );
}

export async function getReview(
    client: DynamoDBClient,
    tableName: string,
    id: string,
): Promise<Review | Resolution | undefined> {
    const result = await client.send(
        new GetItemCommand({ TableName: tableName, Key: reviewKey(id), ConsistentRead: true }),
    );
    return result.Item ? decodeReview(result.Item) : undefined;
}

export async function listReviews(
    client: DynamoDBClient,
    tableName: string,
    limit: number,
    cursor?: string,
): Promise<{ items: Review[]; nextCursor: string | null }> {
    const result = await client.send(
        new QueryCommand({
            TableName: tableName,
            IndexName: 'GSI1',
            KeyConditionExpression: 'GSI1PK = :pk',
            ExpressionAttributeValues: { ':pk': { S: 'REVIEW#PENDING' } },
            Limit: limit,
            ...(cursor
                ? {
                      ExclusiveStartKey: {
                          ...reviewKey(cursor),
                          GSI1PK: { S: 'REVIEW#PENDING' },
                          GSI1SK: { S: `REVIEW#${cursor}` },
                      },
                  }
                : {}),
        }),
    );
    const items = (result.Items || []).map((item) => {
        const review = decodeReview(item);
        if (review.state !== 'pending') throw new Error('Índice de revisão inconsistente');
        return review;
    });
    const last = result.LastEvaluatedKey?.GSI1SK?.S;
    if (result.LastEvaluatedKey && (!last || !last.startsWith('REVIEW#')))
        throw new Error('Cursor de revisão inválido');
    return { items, nextCursor: last ? Buffer.from(last.slice('REVIEW#'.length)).toString('base64url') : null };
}

export async function resolveReview(
    client: DynamoDBClient,
    tableName: string,
    review: Review,
    order: ServiceOrder,
    action: Action,
    justification: string,
): Promise<Resolution> {
    const current = await snapshot(client, tableName, order.id);
    if (!current) throw new Error('OS de revisão não encontrada');
    const previous = current.lastReviewId?.S;
    const result: Resolution = {
        id: review.id,
        state: 'resolved',
        serviceOrderId: review.serviceOrderId,
        operation: review.operation,
        action,
        resendVerified: true,
        justification,
        resultingStatus:
            action === 'allow_retry' ? review.originalStatus : review.operation === 'close' ? 'fechada' : 'cancelada',
        resolvedAt: new Date().toISOString(),
    };
    const cancel = action === 'complete' && review.operation === 'cancel';
    if (cancel && review.cancellationReason === null) throw new Error('Motivo de cancelamento ausente');
    await client.send(
        new TransactWriteItemsCommand({
            TransactItems: [
                {
                    Update: {
                        TableName: tableName,
                        Key: key(order.id),
                        UpdateExpression: `SET #state = :none, #status = :status, #revision = :revision, #updated = :updated, #lastReview = :attempt${
                            cancel ? ', #reason = :reason' : ''
                        }`,
                        ConditionExpression: '#state = :review AND #attempt = :attempt AND #status = :original',
                        ExpressionAttributeNames: {
                            '#state': 'notificationState',
                            '#status': 'status',
                            '#attempt': 'attemptId',
                            '#lastReview': 'lastReviewId',
                            '#revision': 'revision',
                            '#updated': 'updatedAt',
                            ...(cancel ? { '#reason': 'cancellationReason' } : {}),
                        },
                        ExpressionAttributeValues: {
                            ':none': { S: 'none' },
                            ':review': { S: 'manual_review_required' },
                            ':attempt': { S: review.id },
                            ':status': { S: result.resultingStatus },
                            ':original': { S: review.originalStatus },
                            ':revision': { S: randomUUID() },
                            ':updated': { S: result.resolvedAt },
                            ...(cancel && review.cancellationReason !== null
                                ? { ':reason': { S: review.cancellationReason } }
                                : {}),
                        },
                    },
                },
                {
                    Update: {
                        TableName: tableName,
                        Key: reviewKey(review.id),
                        UpdateExpression: 'SET #state = :resolved, #data = :data REMOVE GSI1PK, GSI1SK',
                        ConditionExpression: '#state = :pending',
                        ExpressionAttributeNames: { '#state': 'state', '#data': 'data' },
                        ExpressionAttributeValues: {
                            ':resolved': { S: 'resolved' },
                            ':pending': { S: 'pending' },
                            ':data': { S: JSON.stringify(result) },
                        },
                    },
                },
                ...(cancel
                    ? [
                          {
                              Delete: {
                                  TableName: tableName,
                                  Key: reservationKey(order.technicianCode, order.clientCode, order.date),
                                  ConditionExpression: 'serviceOrderId = :id',
                                  ExpressionAttributeValues: { ':id': { S: order.id } },
                              },
                          },
                      ]
                    : []),
                ...(previous && previous !== review.id
                    ? [{ Delete: { TableName: tableName, Key: reviewKey(previous) } }]
                    : []),
            ],
        }),
    );
    return result;
}
