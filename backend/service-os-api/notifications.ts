import {
    ConditionalCheckFailedException,
    GetItemCommand,
    TransactionCanceledException,
} from '@aws-sdk/client-dynamodb';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { closingTotalMinutes, InvalidClosingOrder } from './closing-validation';
import { AppConfig } from './config';
import { createDynamoDbClient } from './dynamodb';
import { isLocalTime } from './local-time';
import { sendNotification } from './notification-email';
import {
    Action,
    beginAttempt,
    completeAttempt,
    getReview,
    listReviews,
    releaseAttempt,
    requireReview,
    resolveReview,
    snapshot,
} from './notification-store';
import { getServiceOrder, readOrder, ServiceOrder } from './service-orders-store';

type ApiResult = { statusCode: number; body: object };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class RequestError extends Error {
    constructor(public statusCode: number, public code: string, message: string) {
        super(message);
    }
}
function invalid(): never {
    throw new RequestError(400, 'INVALID_REQUEST', 'Dados da requisição inválidos.');
}
function notFound(): never {
    throw new RequestError(404, 'NOT_FOUND', 'Recurso não encontrado.');
}
function conflict(order?: ServiceOrder): never {
    if (order?.notificationState === 'manual_review_required')
        throw new RequestError(409, 'MANUAL_REVIEW_REQUIRED', 'A OS exige revisão manual.');
    if (order?.notificationState === 'in_progress')
        throw new RequestError(409, 'OPERATION_IN_PROGRESS', 'Há uma operação em andamento.');
    throw new RequestError(409, 'ORDER_STATE_CONFLICT', 'A operação não é permitida neste estado.');
}
function parseBody(event: APIGatewayProxyEvent): Record<string, unknown> {
    let data: unknown;
    try {
        data = JSON.parse(
            event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '',
        );
    } catch (error) {
        if (error instanceof SyntaxError) return invalid();
        throw error;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return invalid();
    return Object.fromEntries(Object.entries(data));
}
function cursorId(cursor: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return invalid();
    const bytes = Buffer.from(cursor, 'base64url');
    const id = bytes.toString('utf8');
    if (bytes.toString('base64url') !== cursor || !uuid.test(id)) return invalid();
    return id;
}

export async function handleNotifications(
    event: APIGatewayProxyEvent,
    config: AppConfig,
): Promise<ApiResult | undefined> {
    const method = event.httpMethod.toUpperCase();
    const operation =
        method === 'POST' && event.resource === '/service-orders/{id}/close'
            ? 'close'
            : method === 'POST' && event.resource === '/service-orders/{id}/cancel'
            ? 'cancel'
            : undefined;
    const list = method === 'GET' && event.resource === '/admin/notification-reviews';
    const detail = method === 'GET' && event.resource === '/admin/notification-reviews/{reviewId}';
    const resolve = method === 'POST' && event.resource === '/admin/notification-reviews/{reviewId}/resolve';
    if (!operation && !list && !detail && !resolve) return undefined;
    try {
        const client = createDynamoDbClient(config);
        const table = config.tableName;
        if (operation) {
            const id = event.pathParameters?.id;
            if (!id || !uuid.test(id)) return invalid();
            const body = parseBody(event);
            const field = operation === 'close' ? 'closingTime' : 'reason';
            const value = body[field];
            if (
                Object.keys(body).length !== 1 ||
                typeof value !== 'string' ||
                (operation === 'close' ? !isLocalTime(value) : !value.trim())
            )
                return invalid();
            const current = await getServiceOrder(client, table, id);
            if (!current) return notFound();
            if (
                current.notificationState === 'manual_review_required' ||
                current.notificationState === 'in_progress' ||
                current.status === 'cancelada' ||
                (operation === 'close' && current.status !== 'rascunho')
            )
                return conflict(current);
            const item = await snapshot(client, table, id);
            if (!item) return notFound();
            const order = readOrder(item);
            if (
                order.notificationState === 'manual_review_required' ||
                order.notificationState === 'in_progress' ||
                order.status === 'cancelada' ||
                (operation === 'close' && order.status !== 'rascunho')
            )
                return conflict(order);
            const total = operation === 'close' ? closingTotalMinutes(order, value) : null;
            const profiles = await Promise.all(
                [
                    { type: 'TECH', code: order.technicianCode },
                    { type: 'CLIENT', code: order.clientCode },
                ].map(({ type, code }) =>
                    client.send(
                        new GetItemCommand({
                            TableName: table,
                            Key: { PK: { S: `${type}#${code}` }, SK: { S: 'PROFILE' } },
                            ConsistentRead: true,
                        }),
                    ),
                ),
            );
            const technicianName = profiles[0].Item?.name?.S;
            const technicianEmail = profiles[0].Item?.email?.S;
            const clientEmail = profiles[1].Item?.email?.S;
            if (!technicianName || !technicianEmail || !clientEmail) throw new Error('Dados de notificação ausentes');
            let attempt;
            try {
                attempt = await beginAttempt(client, table, item, operation, value);
            } catch (error) {
                if (error instanceof ConditionalCheckFailedException) {
                    const latest = await getServiceOrder(client, table, id);
                    if (!latest) return notFound();
                    if (
                        latest.notificationState === 'manual_review_required' ||
                        latest.notificationState === 'in_progress' ||
                        latest.status === 'cancelada' ||
                        (operation === 'close' && latest.status !== 'rascunho')
                    )
                        return conflict(latest);
                    throw new RequestError(
                        409,
                        'OPERATION_IN_PROGRESS',
                        'A OS foi alterada concorrentemente. Tente novamente.',
                    );
                }
                throw error;
            }
            const sent = await sendNotification(
                config,
                attempt,
                { name: technicianName, email: technicianEmail },
                clientEmail,
                total,
            );
            if (sent.state !== 'accepted') {
                try {
                    await releaseAttempt(client, table, attempt, sent.state === 'failed' ? 'none' : 'result_unknown');
                } catch (error) {
                    console.error(
                        'Falha ao registrar resultado do envio:',
                        error instanceof Error ? error.name : 'erro desconhecido',
                    );
                    return {
                        statusCode: 503,
                        body: {
                            code: 'NOTIFICATION_RESULT_UNKNOWN',
                            message:
                                'Não foi possível registrar o resultado. Consulte a OS antes de tentar novamente; pode haver duplicidade.',
                        },
                    };
                }
                return sent.state === 'failed'
                    ? {
                          statusCode: 502,
                          body: {
                              code: 'NOTIFICATION_FAILED',
                              message: 'Não foi possível enviar o e-mail. Tente novamente.',
                          },
                      }
                    : {
                          statusCode: 503,
                          body: {
                              code: 'NOTIFICATION_RESULT_UNKNOWN',
                              message: 'Resultado do envio desconhecido. Uma nova tentativa pode duplicar o e-mail.',
                          },
                      };
            }
            try {
                await completeAttempt(client, table, attempt);
            } catch (error) {
                console.error(
                    'Falha ao concluir OS após aceite:',
                    error instanceof Error ? error.name : 'erro desconhecido',
                );
                try {
                    await requireReview(client, table, attempt, sent.messageId);
                    return {
                        statusCode: 503,
                        body: {
                            code: 'NOTIFICATION_STATE_UNCERTAIN',
                            message:
                                'A notificação foi aceita, mas o status não foi atualizado. É necessária intervenção manual.',
                        },
                    };
                } catch (reviewError) {
                    console.error(
                        'Falha ao registrar revisão:',
                        reviewError instanceof Error ? reviewError.name : 'erro desconhecido',
                    );
                    const latest = await snapshot(client, table, id);
                    if (
                        latest?.attemptId?.S === attempt.id &&
                        latest.status?.S === (operation === 'close' ? 'fechada' : 'cancelada')
                    )
                        return { statusCode: 200, body: readOrder(latest) };
                    if (latest?.attemptId?.S === attempt.id && latest.notificationState?.S === 'manual_review_required')
                        return {
                            statusCode: 503,
                            body: {
                                code: 'NOTIFICATION_STATE_UNCERTAIN',
                                message:
                                    'A notificação foi aceita, mas o status não foi atualizado. É necessária intervenção manual.',
                            },
                        };
                    return {
                        statusCode: 503,
                        body: {
                            code: 'NOTIFICATION_RESULT_UNKNOWN',
                            message:
                                'Não foi possível confirmar o estado. Consulte a OS antes de tentar novamente; pode haver duplicidade.',
                        },
                    };
                }
            }
            const completed = await getServiceOrder(client, table, id);
            if (!completed) throw new Error('OS concluída não encontrada');
            return { statusCode: 200, body: completed };
        }
        if (list) {
            const query = event.queryStringParameters || {};
            if (
                Object.keys(query).some((key) => key !== 'limit' && key !== 'cursor') ||
                Object.values(event.multiValueQueryStringParameters || {}).some(
                    (values) => (values?.length || 0) > 1,
                ) ||
                (query.limit !== undefined &&
                    (!/^\d+$/.test(query.limit) || Number(query.limit) < 1 || Number(query.limit) > 100))
            )
                return invalid();
            return {
                statusCode: 200,
                body: await listReviews(
                    client,
                    table,
                    query.limit === undefined ? 50 : Number(query.limit),
                    query.cursor === undefined ? undefined : cursorId(query.cursor),
                ),
            };
        }
        const reviewId = event.pathParameters?.reviewId;
        if (!reviewId || !uuid.test(reviewId)) return invalid();
        const body = resolve ? parseBody(event) : undefined;
        if (
            body &&
            (Object.keys(body).length !== 3 ||
                (body.action !== 'complete' && body.action !== 'allow_retry') ||
                body.resendVerified !== true ||
                typeof body.justification !== 'string' ||
                !body.justification.trim())
        )
            return invalid();
        const review = await getReview(client, table, reviewId);
        if (!review) return notFound();
        if (detail) return { statusCode: 200, body: review };
        if (!body) return invalid();
        const action = body.action as Action;
        const justification = body.justification as string;
        if (review.state === 'resolved') {
            if (review.action !== action || review.justification !== justification) return conflict();
            return { statusCode: 200, body: review };
        }
        const order = await getServiceOrder(client, table, review.serviceOrderId);
        if (!order) throw new Error('OS de revisão não encontrada');
        try {
            return { statusCode: 200, body: await resolveReview(client, table, review, order, action, justification) };
        } catch (error) {
            if (!(error instanceof TransactionCanceledException)) throw error;
            const latest = await getReview(client, table, reviewId);
            if (!latest) return notFound();
            if (latest.state === 'resolved' && latest.action === action && latest.justification === justification)
                return { statusCode: 200, body: latest };
            if (latest.state === 'resolved') return conflict();
            if (error.CancellationReasons?.some((reason) => reason.Code === 'TransactionConflict'))
                throw new RequestError(409, 'OPERATION_IN_PROGRESS', 'Há uma operação em andamento.');
            throw error;
        }
    } catch (error) {
        if (error instanceof RequestError)
            return { statusCode: error.statusCode, body: { code: error.code, message: error.message } };
        if (error instanceof InvalidClosingOrder)
            return {
                statusCode: 422,
                body: { code: 'ORDER_VALIDATION_FAILED', message: 'A OS não satisfaz as regras de fechamento.' },
            };
        console.error('Falha ao processar notificação:', error instanceof Error ? error.name : 'erro desconhecido');
        return { statusCode: 500, body: { code: 'INTERNAL_ERROR', message: 'Erro interno ao processar notificação.' } };
    }
}
