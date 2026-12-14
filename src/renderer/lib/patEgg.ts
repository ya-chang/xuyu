// 碰一碰：本地碰一碰文案与后续「AI 随机碰一碰」的桩。
// 纯函数 + 注入随机数，便于测试确定性；不走模型（B 案例）。
// 2.1.1：彩蛋文案已按用户要求下线，只保留「碰回来 / 无反应」两档。
// 2.1.2：双击对方头像不再触发回碰（bug 修复）；回碰文案 pickPatReply 保留给
// 后续「AI 随机有概率碰一碰」桩使用（maybeAiPatBack）。

export interface PatReply {
  kind: 'none' | 'pat'
  /** 碰回来时的展示文案 */
  text: string
  /** 碰回来时的后缀（如「小脑袋」） */
  suffix: string
}

/**
 * 根据随机数决定对方的反应（保留给后续 AI 碰一碰桩使用）：
 * - roll < 0.55：对方碰回来（碰一碰消息）
 * - 其余：没有反应
 * 2.1.1：原 0.10 以下的彩蛋区间并入碰回来，彩蛋文案不再出现。
 */
export function pickPatReply(roll: number, targetName: string, suffix: string): PatReply {
  const safeRoll = Number.isFinite(roll) ? Math.min(Math.max(roll, 0), 0.999999) : 0
  const safeSuffix = suffix.trim() || '小脑袋'
  if (safeRoll < 0.55) {
    return {
      kind: 'pat',
      text: `${targetName}碰了碰你的${safeSuffix}`,
      suffix: safeSuffix
    }
  }
  return { kind: 'none', text: '', suffix: safeSuffix }
}

/**
 * 2.1.2 留桩：后续「AI 随机有概率碰一碰」在这里接入（用户碰一碰后 AI 可能随机碰回来）。
 * 当前恒不触发、无随机数消耗，保持行为确定；接入后返回 kind:'pat' 即可，调用方已就绪。
 */
export function maybeAiPatBack(_targetName: string, suffix: string): PatReply {
  return { kind: 'none', text: '', suffix: suffix.trim() || '小脑袋' }
}
