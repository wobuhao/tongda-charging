import { createDecipheriv, createSign, randomBytes } from 'node:crypto';
import {
  buildDeterministicOutRefundNo,
  type IWechatPayProvider,
  type PrepayCreateParams,
  type PrepayCreateResult,
  type RefundCreateParams,
  type RefundCreateResult,
} from './pay-provider.js';

export interface WechatPayV3Config {
  appId: string;
  mchId: string;
  mchSerialNo: string;
  apiV3Key: string;
  privateKeyPem: string;
  notifyUrl: string;
  refundNotifyUrl: string;
}

/** 微信支付 APIv3 回调密文解密（AEAD_AES_256_GCM） */
export function decryptWechatV3Resource(params: {
  apiV3Key: string;
  ciphertext: string;
  nonce: string;
  associatedData: string;
}): string {
  const buf = Buffer.from(params.ciphertext, 'base64');
  const authTag = buf.subarray(buf.length - 16);
  const encrypted = buf.subarray(0, buf.length - 16);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(params.apiV3Key, 'utf8'),
    Buffer.from(params.nonce, 'utf8')
  );
  decipher.setAuthTag(authTag);
  decipher.setAAD(Buffer.from(params.associatedData, 'utf8'));
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

/**
 * 微信支付 APIv3 生产提供者（待通达集团直连商户号证书下发后直接切换启用）
 */
export class WechatPayV3Provider implements IWechatPayProvider {
  readonly mode = 'apiv3' as const;
  private readonly baseUrl = 'https://api.mch.weixin.qq.com';

  constructor(private readonly cfg: WechatPayV3Config) {}

  private buildAuthHeader(method: string, canonicalUrl: string, body: string): string {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = randomBytes(16).toString('hex');
    const message = `${method}\n${canonicalUrl}\n${timestamp}\n${nonceStr}\n${body}\n`;
    const signature = createSign('RSA-SHA256').update(message).sign(this.cfg.privateKeyPem, 'base64');
    return `WECHATPAY2-SHA256-RSA2048 mchid="${this.cfg.mchId}",nonce_str="${nonceStr}",timestamp="${timestamp}",serial_no="${this.cfg.mchSerialNo}",signature="${signature}"`;
  }

  private signJsapiPay(prepayId: string): PrepayCreateResult['jsapiPayParams'] {
    const timeStamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = randomBytes(16).toString('hex');
    const pkg = `prepay_id=${prepayId}`;
    const message = `${this.cfg.appId}\n${timeStamp}\n${nonceStr}\n${pkg}\n`;
    const paySign = createSign('RSA-SHA256').update(message).sign(this.cfg.privateKeyPem, 'base64');
    return { timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign };
  }

  async createJsapiPrepay(params: PrepayCreateParams): Promise<PrepayCreateResult> {
    const path = '/v3/pay/transactions/jsapi';
    const body = JSON.stringify({
      appid: this.cfg.appId,
      mchid: this.cfg.mchId,
      description: params.description,
      out_trade_no: params.orderNo,
      notify_url: this.cfg.notifyUrl,
      amount: { total: params.amountFen, currency: 'CNY' },
      payer: { openid: params.openid },
    });
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: this.buildAuthHeader('POST', path, body),
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`微信 JSAPI 下单失败: HTTP ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as { prepay_id: string };
    return {
      prepayId: json.prepay_id,
      jsapiPayParams: this.signJsapiPay(json.prepay_id),
    };
  }

  async createRefund(params: RefundCreateParams): Promise<RefundCreateResult> {
    const path = '/v3/refund/domestic/refunds';
    const outRefundNo = buildDeterministicOutRefundNo(params.orderNo);
    const body = JSON.stringify({
      transaction_id: params.wxTransactionId,
      out_refund_no: outRefundNo,
      reason: params.reason,
      notify_url: this.cfg.refundNotifyUrl,
      amount: {
        refund: params.refundAmountFen,
        total: params.totalAmountFen,
        currency: 'CNY',
      },
    });
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: this.buildAuthHeader('POST', path, body),
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`微信原路退款失败: HTTP ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as { refund_id: string; status: string };
    return {
      outRefundNo,
      wxRefundId: json.refund_id,
      status: json.status === 'SUCCESS' ? 'SUCCESS' : 'PROCESSING',
    };
  }
}
