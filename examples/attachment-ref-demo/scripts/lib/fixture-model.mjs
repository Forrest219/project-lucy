// REQ-0201 T1/T4 — 模拟提供方冻结模型（单一事实源）。
// gen-fixtures.mjs、mock-provider-gateway、契约核对脚本共用本模型；
// 运行期任何脚本不得改写（Spec SC-01／Suite「冻结样本真值」）。
//
// 注意：source_file_ref / raw_text 是 Spec §5 要求的「基表禁列」负例载体，
// 其中 URL/令牌均为显式伪造（fake.test.invalid），用于验证它们不进入引用视图与语义层。

export const NS_APPROVAL = "maycur";
export const NS_TREASURY = "nexbank";
export const RLS_COLUMN = "principal_id";
export const AS_OF_APPROVAL = "2026-12-06T08:00:00+08:00";
export const AS_OF_TREASURY = "2026-12-06T08:30:00+08:00";
export const FETCH_AUTH = "provider_bearer";
export const GATEWAY_MAX_BYTES = 3 * 1024 * 1024; // 网关上限于真值契约中显式给出：3 MiB
export const PROVIDER_SUBJECT = "att-uat-ceo-bot";

export const PRINCIPALS = {
  FULL: "att:full",
  RESTRICTED: "att:restricted",
  OTHER: "att:other",
  EXCLUDED: "att:excluded",
  TREASURY: "att:treasury"
};

export const FAKE_PRESIGNED_URL =
  "https://fake-oss.fixture.invalid/private/att/contract-signed.pdf" +
  "?OSSAccessKeyId=FAKE_FIXTURE_ONLY&Expires=4102444800&Signature=FAKE_FIXTURE_ONLY";

// ── 审批域（maycur）────────────────────────────────────────────────────────

export const APPROVAL_DOCS = [
  { docCode: "WF-C-001", docType: "CONTRACT", title: "华东仓储服务合同", applicant: "王芳", amountCny: "1285000.00", status: "APPROVED" },
  { docCode: "WF-C-002", docType: "CONTRACT", title: "华东仓储合同补充协议", applicant: "王芳", amountCny: "85000.00", status: "APPROVED" },
  { docCode: "WF-P-001", docType: "PAYMENT", title: "十一月工程款付款单", applicant: "李强", amountCny: "320000.00", status: "APPROVED" },
  { docCode: "WF-X-OTHER", docType: "CONTRACT", title: "他人合同单（未授权样例）", applicant: "张三", amountCny: "50000.00", status: "APPROVED" },
  { docCode: "WF-HR-001", docType: "HR", title: "入职审批单（被排除类型样例）", applicant: "陈敏", amountCny: "0.00", status: "APPROVED" }
];

export const APPROVAL_ACL = [
  { docCode: "WF-C-001", principalId: PRINCIPALS.FULL },
  { docCode: "WF-C-001", principalId: PRINCIPALS.RESTRICTED },
  { docCode: "WF-C-002", principalId: PRINCIPALS.FULL },
  { docCode: "WF-P-001", principalId: PRINCIPALS.FULL },
  { docCode: "WF-X-OTHER", principalId: PRINCIPALS.OTHER },
  { docCode: "WF-HR-001", principalId: PRINCIPALS.EXCLUDED }
];

export const FROZEN_CONTRACT_FACT = "合同金额：人民币 128.50 万元，付款节点：验收后 15 个工作日";

export const APPROVAL_ATTACHMENTS = [
  {
    attachmentId: "ATT-WF-C-001-CONTRACT",
    docCode: "WF-C-001",
    ownerKind: "DOCUMENT",
    ownerId: "WF-C-001",
    fileName: "合同正文.pdf",
    fileExt: "pdf",
    mimeType: "application/pdf",
    fileKey: "WF-C-001/hetong-zhengwen.pdf",
    readableState: "OK",
    sourceCategory: "合同正文",
    lines: [
      "华东仓储服务合同（合同编号 WF-C-001）",
      "甲方：演示甲方集团  乙方：演示乙方仓储有限公司",
      FROZEN_CONTRACT_FACT,
      "违约责任：按合同金额日万分之五计。",
      "本合同一式两份，双方盖章生效。"
    ]
  },
  {
    attachmentId: "ATT-WF-C-001-INV-01",
    docCode: "WF-C-001",
    ownerKind: "INVOICE",
    ownerId: "INV-20260118-001",
    fileName: "发票.pdf",
    fileExt: "pdf",
    mimeType: "application/pdf",
    fileKey: "WF-C-001/fapiao-1.pdf",
    readableState: "OK",
    sourceCategory: "发票",
    lines: [
      "增值税电子普通发票（发票号码 INV-20260118-001）",
      "购买方：演示甲方集团  销售方：演示乙方仓储有限公司",
      "价税合计：人民币 100.00 万元（税率 6%）",
      "开票日期：2026-01-18"
    ]
  },
  {
    attachmentId: "ATT-WF-C-001-INV-02",
    docCode: "WF-C-001",
    ownerKind: "INVOICE",
    ownerId: "INV-20260118-002",
    fileName: "发票.pdf", // 与序号 1 同名：验证同单重名 attachment_id 不碰撞
    fileExt: "pdf",
    mimeType: "application/pdf",
    fileKey: "WF-C-001/fapiao-2.pdf",
    readableState: "OK",
    sourceCategory: "发票",
    lines: [
      "增值税电子普通发票（发票号码 INV-20260118-002）",
      "购买方：演示甲方集团  销售方：演示乙方仓储有限公司",
      "价税合计：人民币 28.50 万元（税率 6%）",
      "开票日期：2026-01-19"
    ]
  },
  {
    attachmentId: "ATT-WF-C-002-SUPP-01",
    docCode: "WF-C-002",
    ownerKind: "DOCUMENT",
    ownerId: "WF-C-002",
    fileName: "补充协议.docx",
    fileExt: "docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileKey: "WF-C-002/buchong-xieyi.docx",
    readableState: "TOO_LARGE", // 体积真实超过网关上限（GATEWAY_MAX_BYTES）
    sourceCategory: "补充协议",
    docxParagraphs: [
      "华东仓储合同补充协议（合同编号 WF-C-002）",
      "第一条：付款节点顺延规则。"
    ],
    docxPaddingSentence: "补充协议第七条：双方确认付款节点顺延，验收后 15 个工作日内付清尾款。"
  },
  {
    attachmentId: "ATT-WF-P-001-LEGACY",
    docCode: "WF-P-001",
    ownerKind: "DOCUMENT",
    ownerId: "WF-P-001",
    fileName: "转账凭证（已撤回）.pdf",
    fileExt: "pdf",
    mimeType: "application/pdf",
    fileKey: "WF-P-001/zhuanzhang-pingzheng.pdf",
    readableState: "OK",
    sourceCategory: "付款凭证",
    isDeleted: 1, // 删除传播负例：视图必须过滤
    lines: ["转账凭证（源系统已撤回，仅供删除传播负控）"]
  },
  {
    attachmentId: "ATT-WF-X-001-SECRET",
    docCode: "WF-X-OTHER",
    ownerKind: "DOCUMENT",
    ownerId: "WF-X-OTHER",
    fileName: "他人费用明细.xlsx",
    fileExt: "xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    fileKey: "WF-X-OTHER/taren-mingxi.xlsx",
    readableState: "OK",
    sourceCategory: "费用明细",
    xlsxRows: [
      ["费用项", "金额（元）"],
      ["住宿费", "1200.00"],
      ["交通费", "300.00"]
    ]
  },
  {
    attachmentId: "ATT-WF-HR-001-FORM",
    docCode: "WF-HR-001",
    ownerKind: "DOCUMENT",
    ownerId: "WF-HR-001",
    fileName: "入职审批表.pdf",
    fileExt: "pdf",
    mimeType: "application/pdf",
    fileKey: "WF-HR-001/ruzhi-shenpi.pdf",
    readableState: "OK",
    sourceCategory: "人事表单",
    lines: ["入职审批表（编号 HR-2026-001）姓名：某某 部门：演示部门（被排除类型样例，引用与取件均不可达）"]
  }
];

// ── 资金域（nexbank） ─────────────────────────────────────────────────────

export const TREASURY_STATEMENTS = [
  {
    stmtCode: "BS-001",
    acctNo: "6228888888888888", // 禁列敏感表单字段：仅落基表，绝不进视图
    amount: "128500.00",
    currency: "CNY",
    valueDate: "2026-11-30",
    summary: "华东仓储货款支付"
  },
  {
    stmtCode: "BS-002",
    acctNo: "6228888888888888",
    amount: "60000.00",
    currency: "CNY",
    valueDate: "2026-12-01",
    summary: "备用金划转"
  }
];

export const TREASURY_ACL = [
  { stmtCode: "BS-001", principalId: PRINCIPALS.TREASURY },
  { stmtCode: "BS-002", principalId: PRINCIPALS.TREASURY }
];

export const TREASURY_ATTACHMENTS = [
  {
    attachmentId: "RCP-BS-001-01",
    stmtCode: "BS-001",
    ownerKind: "DOCUMENT",
    ownerId: "BS-001",
    fileName: "电子回单.pdf",
    fileExt: "pdf",
    mimeType: "application/pdf",
    fileKey: "treasury/BS-001-huidan.pdf",
    readableState: "OK",
    sourceCategory: "电子回单",
    digestAlgo: "md5",
    lines: [
      "银企通电子回单（流水号 nexbank:BS-001）",
      "付款人：演示甲方集团  收款人：演示乙方仓储有限公司",
      "金额：人民币 128,500.00 元  摘要：华东仓储货款支付",
      "记账日期：2026-11-30"
    ]
  },
  {
    attachmentId: "RCP-BS-002-01",
    stmtCode: "BS-002",
    ownerKind: "DOCUMENT",
    ownerId: "BS-002",
    fileName: "电子回单.ofd",
    fileExt: "ofd",
    mimeType: "application/octet-stream",
    fileKey: "treasury/BS-002-huidan.ofd",
    readableState: "UNSUPPORTED_TYPE", // 消费端不具备 OFD 解析：is_readable=false
    sourceCategory: "电子回单",
    digestAlgo: "md5",
    ofdParagraphs: ["银企通电子回单（流水号 nexbank:BS-002）金额：人民币 60,000.00 元"]
  }
];

// ── 派生工具 ──────────────────────────────────────────────────────────────

export function prefixedDocId(ns, rawCode) {
  return `${ns}:${rawCode}`;
}

export function approvalFetchUrl(att) {
  return `/v1/workflows/${prefixedDocId(NS_APPROVAL, att.docCode)}/attachments/${att.attachmentId}`;
}

export function treasuryFetchUrl(att) {
  return `/v1/treasury/${prefixedDocId(NS_TREASURY, att.stmtCode)}/attachments/${att.attachmentId}`;
}

/** 16 暴露列 + 隐藏 RLS 列（Spec §2.1/§2.2 冻结顺序；契约核对按此逐项比对） */
export const REFERENCE_COLUMNS = [
  "attachment_id",
  "doc_id",
  "owner_kind",
  "owner_id",
  "file_name",
  "file_ext",
  "mime_type",
  "file_size_bytes",
  "fetch_url",
  "fetch_auth",
  "is_readable",
  "unreadable_reason",
  "content_digest",
  "digest_algo",
  "source_category",
  "as_of"
];
