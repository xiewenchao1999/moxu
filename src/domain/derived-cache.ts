/**
 * 派生数据缓存总入口（全内存，不写 YAML / data.json，不新增持久键）。
 *
 * 各领域模块内部按内容指纹维护最近快照的派生结果；这里只提供统一清理与统计，
 * 供设置页/诊断或测试在需要时释放内存。
 */
import { resetReferenceIndexCache } from "./reference-index";
import { resetChangeSearchCache } from "./change-search";
import { clearCastMatrixCache } from "./cast-matrix";
import { clearProjectStatsCache } from "./stats";
import { clearThreadBoardCache } from "./thread-board";

export {
  buildReferenceIndex,
  buildReferenceIndexFromSnapshot,
  referenceIndexCacheStats,
  resetReferenceIndexCache,
} from "./reference-index";
export { changeSearchCacheStats, resetChangeSearchCache, searchChanges } from "./change-search";
export { buildCastMatrix, clearCastMatrixCache } from "./cast-matrix";
export { clearProjectStatsCache, projectStats } from "./stats";
export { buildThreadBoard, clearThreadBoardCache } from "./thread-board";
export { FingerprintBuilder, fingerprintProse, fingerprintText } from "./content-fingerprint";

/** 一次性释放全部派生缓存；仅在内存中生效，不影响任何笔记或设置。 */
export function clearDerivedCaches(): void {
  resetReferenceIndexCache();
  resetChangeSearchCache();
  clearCastMatrixCache();
  clearProjectStatsCache();
  clearThreadBoardCache();
}
