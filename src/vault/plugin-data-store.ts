/**
 * data.json 的安全读写边界（v0.4 FR-27）。
 *
 * - 每次更新都重新读取最新原始对象，再合并本次补丁，不使用启动时旧快照覆盖；
 * - 同一实例的更新串行执行，并共享同一插件对象上的队列；
 * - 整体读取/JSON 解析失败时进入禁写状态，修复并成功重读前绝不整对象回写；
 * - 未知顶层字段和未触碰的坏回执原样保留。
 */

export type PluginDataObject = Record<string, unknown>;

export class PluginDataUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PluginDataUnavailableError";
  }
}

export class PluginDataContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginDataContractError";
  }
}

interface DataPluginLike {
  loadData(): Promise<unknown>;
  saveData(data: unknown): Promise<void>;
  manifest?: { dir?: string };
  app?: { vault?: { adapter?: {
    exists(path: string): Promise<boolean>;
    read(path: string): Promise<string>;
  } } };
}

// 同一插件即使被多个存储包装，也共用一条保存队列，避免两套串行链互相覆盖。
const queues = new WeakMap<object, Promise<unknown>>();

function isPlainObject(value: unknown): value is PluginDataObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export class PluginDataStore {
  private blocked = false;
  private warning?: string;

  constructor(private plugin: DataPluginLike) {}

  get isBlocked(): boolean { return this.blocked; }
  get blockedReason(): string | undefined { return this.warning; }

  /**
   * 读取最新对象；null/缺失 data.json 等价于空对象。
   * 桌面宿主提供 manifest.dir 时直接读原始文本，避免 loadData 吞掉 JSON 解析错误。
   */
  async read(): Promise<PluginDataObject> {
    let saved: unknown;
    try {
      const dir = this.plugin.manifest?.dir?.replace(/^\/+|\/+$/g, "");
      const adapter = this.plugin.app?.vault?.adapter;
      if (dir && adapter) {
        const path = `${dir}/data.json`;
        if (await adapter.exists(path)) {
          const raw = await adapter.read(path);
          saved = raw.trim() ? JSON.parse(raw) : {};
        } else {
          saved = null;
        }
      } else {
        saved = await this.plugin.loadData();
      }
    } catch (error) {
      this.blocked = true;
      this.warning = error instanceof Error ? error.message : String(error);
      throw new PluginDataUnavailableError(
        "data.json 无法读取或解析；为避免覆盖原文件，已禁止设置、忽略和复核标记写入。请先备份并修复，再重新读取。",
        { cause: error },
      );
    }
    if (saved !== null && saved !== undefined && !isPlainObject(saved)) {
      this.blocked = true;
      this.warning = "data.json 顶层不是 JSON 对象";
      throw new PluginDataUnavailableError(
        "data.json 顶层结构不是对象；为避免覆盖原文件，已禁止整对象回写。请备份并修复后重新读取。",
      );
    }
    this.blocked = false;
    this.warning = undefined;
    return (saved as PluginDataObject | null | undefined) ?? {};
  }

  /** 显式重读；成功即解除故障降级，失败继续禁写。 */
  async reload(): Promise<PluginDataObject> {
    return this.read();
  }

  /**
   * 原子地执行“重读 → 局部修改 → 全量保存最新对象”。
   * mutator 只修改需要变更的字段；返回值会在保存成功后原样交给调用方。
   */
  update<T>(mutator: (draft: PluginDataObject) => T): Promise<T> {
    const previous = queues.get(this.plugin) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(async () => {
      const draft = await this.read();
      const result = mutator(draft);
      try {
        await this.plugin.saveData(draft);
      } catch (error) {
        throw new Error(`data.json 写入失败：${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      return result;
    });
    queues.set(this.plugin, run);
    return run;
  }
}

export function childObject(
  parent: PluginDataObject,
  key: string,
  options: { create?: boolean; label: string } = { create: true, label: key },
): PluginDataObject | undefined {
  if (key === "__proto__" || key === "constructor" || key === "prototype") {
    throw new PluginDataContractError(`${options.label} 含保留键，已停止保存。`);
  }
  const current = Object.prototype.hasOwnProperty.call(parent, key) ? parent[key] : undefined;
  if (current === undefined) {
    if (options.create === false) return undefined;
    const created: PluginDataObject = {};
    Object.defineProperty(parent, key, { value: created, writable: true, enumerable: true, configurable: true });
    return created;
  }
  if (!isPlainObject(current)) {
    throw new PluginDataContractError(`${options.label} 不是对象；为避免覆盖未知数据，已停止保存。`);
  }
  return current;
}
