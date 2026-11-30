export interface PrepayCreateParams {
  orderNo: string;
  openid: string;
  amountFen: number;
  description: string;
}

export interface PrepayCreateResult {
  prepayId: string;
  jsapiPayParams: {
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: 'RSA';
    paySign: string;
  };
}

export interface RefundCreateParams {
  orderNo: string;
  wxTransactionId: string;
  totalAmountFen: number;
  refundAmountFen: number;
  reason: string;
}

export interface RefundCreateResult {
  outRefundNo: string;
  wxRefundId: string;
  status: 'SUCCESS' | 'PROCESSING';
}

export interface IWechatPayProvider {
  readonly mode: 'mock' | 'apiv3';
  createJsapiPrepay(params: PrepayCreateParams): Promise<PrepayCreateResult>;
  createRefund(params: RefundCreateParams): Promise<RefundCreateResult>;
}

/** 确定性商户退款单号构造器：RF_ + orderNo，天然杜绝重复退款 */
export function buildDeterministicOutRefundNo(orderNo: string): string {
  return `RF_${orderNo}`;
}

/** 本地沙箱 Mock 支付提供者（供合规审批期与 T5/T6 仿真演练使用） */
export class WechatPayMockProvider implements IWechatPayProvider {
  readonly mode = 'mock' as const;
  private readonly refundHistory = new Map<string, RefundCreateResult>();

  async createJsapiPrepay(params: PrepayCreateParams): Promise<PrepayCreateResult> {
    const prepayId = `mock_prepay_${params.orderNo}`;
    return {
      prepayId,
      jsapiPayParams: {
        timeStamp: String(Math.floor(Date.now() / 1000)),
        nonceStr: `mock_${params.orderNo.slice(-8)}`,
        package: `prepay_id=${prepayId}`,
        signType: 'RSA',
        paySign: `MOCK_SIGN_${params.orderNo}`,
      },
    };
  }

  async createRefund(params: RefundCreateParams): Promise<RefundCreateResult> {
    const outRefundNo = buildDeterministicOutRefundNo(params.orderNo);
    const existing = this.refundHistory.get(outRefundNo);
    if (existing) {
      return existing;
    }
    const result: RefundCreateResult = {
      outRefundNo,
      wxRefundId: `mock_refund_${params.orderNo}`,
      status: 'SUCCESS',
    };
    this.refundHistory.set(outRefundNo, result);
    return result;
  }
}
