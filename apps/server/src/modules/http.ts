import type { FastifyInstance } from 'fastify';
import type { z, ZodTypeAny } from 'zod';
import { HttpError } from './auth/rbac.js';

/** Zod 校验：失败统一映射为 400 业务异常（返回带默认值收敛后的输出类型） */
export function parseWith<TSchema extends ZodTypeAny>(schema: TSchema, data: unknown): z.infer<TSchema> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const detail = result.error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ');
    throw new HttpError(400, detail || '请求参数校验失败');
  }
  return result.data;
}

/** 统一错误响应：业务异常映射状态码，其余按 500 兜底（严禁泄漏堆栈） */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      void reply.status(error.statusCode).send({ code: error.statusCode, message: error.message });
      return;
    }
    app.log.error(error);
    void reply.status(500).send({ code: 500, message: '服务器内部错误' });
  });
}
