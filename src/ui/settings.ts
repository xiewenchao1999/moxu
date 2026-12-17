import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type MoxuPlugin from "../../main";
import { TEMPLATE_KINDS, type TemplateKind } from "../domain/templates";
import { ConfirmModal } from "./modals";

export class MoxuSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: MoxuPlugin) { super(app, plugin); }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "墨序 · 写作台" });
    containerEl.createEl("p", { cls: "moxu-settings-note", text: "无账号、无网络请求、无遥测。正文只从你的 vault 读取；插件设置不保存正文。" });

    new Setting(containerEl).setName("当前作品").setDesc("工作台命令默认打开此作品。也可在顶部切换。").addDropdown((dropdown) => {
      for (const project of this.plugin.projects) dropdown.addOption(project.path, project.title);
      dropdown.setValue(this.plugin.settings.activeProject ?? "");
      dropdown.onChange(async (value) => {
        const switched = await this.plugin.selectProject(value);
        if (!switched) dropdown.setValue(this.plugin.currentProject?.path ?? "");
      });
    });

    new Setting(containerEl)
      .setName("作品管理")
      .setDesc("也可在写作台右上角菜单或文件树右键菜单中新建、接管作品。")
      .addButton((button) => button.setButtonText("新建作品").onClick(() => void this.plugin.createProject()))
      .addButton((button) => button.setButtonText("接管现有作品").onClick(() => void this.plugin.adoptProject()));

    new Setting(containerEl)
      .setName("跟随当前笔记所在作品")
      .setDesc("打开某部作品的笔记时，写作台自动切换到该作品；关闭后只在你手动切换时改变。")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.followActiveNote).onChange(async (value) => {
        await this.plugin.setFollowActiveNote(value);
      }));

    new Setting(containerEl)
      .setName("启动时自动打开写作伴侣")
      .setDesc("启动后若已选择作品，在右侧边栏打开本章上下文。关闭后仍可从命令面板或作品菜单手动打开。")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.autoOpenCompanion).onChange(async (value) => {
        await this.plugin.setAutoOpenCompanion(value);
      }));

    containerEl.createEl("h3", { text: "界面" });
    new Setting(containerEl)
      .setName("列表密度默认值")
      .setDesc("规划、设定、线索、作品列表的初始行高；仍可在四页页内切换。≤430px 时紧凑档禁用并使用标准行高。")
      .addDropdown((dropdown) => {
        dropdown.addOption("dense", "紧凑（32px）");
        dropdown.addOption("standard", "标准（44px）");
        dropdown.addOption("comfy", "宽松（56px）");
        dropdown.setValue(this.plugin.settings.viewPrefs.listDensity);
        dropdown.onChange(async (value) => {
          await this.plugin.setViewPrefs({ listDensity: value === "dense" || value === "comfy" ? value : "standard" });
          this.display();
        });
      });
    new Setting(containerEl)
      .setName("侧栏默认分段")
      .setDesc("打开写作伴侣时先显示本章、资料还是更多；不影响主区五页。")
      .addDropdown((dropdown) => {
        dropdown.addOption("write", "本章");
        dropdown.addOption("lookup", "资料");
        dropdown.addOption("more", "更多");
        dropdown.setValue(this.plugin.settings.viewPrefs.sidebarTab);
        dropdown.onChange(async (value) => {
          await this.plugin.setViewPrefs({ sidebarTab: value === "lookup" || value === "more" ? value : "write" });
        });
      });
    new Setting(containerEl)
      .setName("显示“本次”")
      .setDesc("Header 第一行的会话字数；只在本机内存累计，关闭 Obsidian 即归零。")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.viewPrefs.showSessionGoal).onChange(async (value) => {
        await this.plugin.setViewPrefs({ showSessionGoal: value });
      }));
    new Setting(containerEl)
      .setName("正文排版")
      .setDesc("行距、段距、首行缩进与字号只作用于墨序打开的正文，写入 data.json，不改笔记。")
      .addButton((button) => button.setButtonText("打开排版…").onClick(() => void this.plugin.openReadingLayout()))
      .addButton((button) => button.setButtonText("恢复默认").onClick(async () => {
        await this.plugin.resetReaderPrefs();
        new Notice("已恢复默认排版并跟随 Obsidian。", 5000);
      }));

    containerEl.createEl("h3", { text: "新建模板" });
    const templateLabels: Record<TemplateKind, string> = {
      chapter: "章节", character: "人物", location: "地点", rule: "规则", foreshadow: "伏笔",
    };
    containerEl.createEl("p", {
      cls: "moxu-settings-note",
      text: "每行一个 YAML 字段，例如 status: draft。只允许该类型 schema 内字段；未知字段会在新建预览中列出并忽略。模板只影响新建，不改已有文件。",
    });
    for (const kind of TEMPLATE_KINDS) {
      new Setting(containerEl)
        .setName(`${templateLabels[kind]}模板`)
        .addTextArea((area) => {
          area.setPlaceholder("每行一个 YAML 字段")
            .setValue(this.plugin.settings.templates[kind] ?? "");
          area.inputEl.rows = 3;
          area.inputEl.addEventListener("blur", () => {
            void this.plugin.saveTemplate(kind, area.getValue());
          });
        })
        .addButton((button) => button.setButtonText("清除").onClick(async () => {
          await this.plugin.saveTemplate(kind, "");
          this.display();
        }));
    }

    containerEl.createEl("h3", { text: "敏感词自查" });
    new Setting(containerEl)
      .setName("词表路径")
      .setDesc("vault 内 .txt 或 .md 文件；一行一词，# 开头为注释。只保存路径，不复制词表内容。")
      .addText((text) => {
        text.setPlaceholder("素材/敏感词.txt")
          .setValue(this.plugin.settings.sensitiveWordListPath ?? "");
        text.inputEl.addEventListener("blur", () => {
          void this.plugin.saveSensitiveListPath(text.getValue().trim() || undefined);
        });
      })
      .addButton((button) => button.setButtonText("检查").onClick(async () => {
        const load = await this.plugin.loadSensitiveList();
        if (!load) new Notice("尚未设置词表路径。", 5000);
        else if (load.status === "ok") new Notice(`词表可读：${load.path}，共 ${load.list.words.length} 词。`, 6000);
        else new Notice(load.message, 8000);
      }));

    new Setting(containerEl)
      .setName("伏笔提醒阈值")
      .setDesc("埋设后跨过多少章仍未登记兑现时提醒。仅作结构提示，不判断情节对错。")
      .addSlider((slider) => slider.setLimits(3, 40, 1).setValue(this.plugin.settings.overdueThreshold).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.overdueThreshold = value;
        await this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName("每日字数目标")
      .setDesc("作品索引中的 dailyGoal 优先；这里用于新建作品和缺失值。")
      .addText((text) => {
        text.setPlaceholder("1000").setValue(String(this.plugin.settings.defaultDailyGoal));
        const error = containerEl.createEl("p", { cls: "moxu-setting-error", attr: { role: "alert" } });
        error.style.display = "none";
        text.inputEl.addEventListener("blur", () => {
          const n = Number(text.getValue());
          if (!Number.isFinite(n) || n <= 0) {
            error.textContent = "每日目标必须是大于 0 的有限数字；已恢复上次有效值。";
            error.style.display = "";
            text.setValue(String(this.plugin.settings.defaultDailyGoal));
            return;
          }
          error.style.display = "none";
        });
        text.onChange(async (value) => {
          const n = Number(value);
          if (Number.isFinite(n) && n > 0) {
            this.plugin.settings.defaultDailyGoal = Math.floor(n);
            error.style.display = "none";
            await this.plugin.saveSettings();
          } else if (value.trim()) {
            error.textContent = "请输入大于 0 的有限数字；失焦后恢复有效值。";
            error.style.display = "";
          }
        });
      });

    new Setting(containerEl)
      .setName("生成原生 Bases 视图")
      .setDesc("在作品文件夹写入 chapters.base、outline.base、threads.base 与 changes.base。需要支持 Bases 的 Obsidian 版本；不影响旧稿。")
      .addButton((button) => button.setButtonText("生成视图").onClick(async () => {
        button.setDisabled(true);
        try {
          await this.plugin.generateBases();
          button.setButtonText("已生成");
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error), 10000);
          button.setButtonText("重试生成");
        } finally {
          button.setDisabled(false);
        }
      }));

    const receiptCount = (scope: "project" | "all") => {
      const projects = scope === "project"
        ? [this.plugin.currentProject?.path].filter((path): path is string => !!path)
        : Object.keys(this.plugin.reviewReceiptData);
      return projects.reduce((sum, path) => sum + Object.keys(this.plugin.reviewReceiptData[path]?.items ?? {}).length, 0);
    };
    new Setting(containerEl)
      .setName("复核标记")
      .setDesc("只存于 data.json，可删除且不影响 Markdown；不自动清理已移动或缺失笔记的旧回执。")
      .addButton((button) => button.setButtonText("清除当前作品复核标记").setDisabled(this.plugin.pluginData.isBlocked || !this.plugin.currentProject).onClick(() => {
        const count = receiptCount("project");
        new ConfirmModal(this.app, "清除当前作品复核标记", `将删除当前作品下 ${count} 条最新复核回执，保留其他作品、设置、历史、忽略项与未知字段；不删除任何 Markdown。`, "清除当前作品", async () => {
          await this.plugin.clearReviewReceipts("project");
          new Notice("当前作品的复核标记已清除。", 5000);
          this.display();
        }).open();
      }))
      .addButton((button) => button.setButtonText("清除全部复核标记").setDisabled(this.plugin.pluginData.isBlocked).onClick(() => {
        const count = receiptCount("all");
        new ConfirmModal(this.app, "清除全部复核标记", `将删除全部作品共 ${count} 条复核回执，保留设置、写作历史、忽略项、未知字段和所有 Markdown。`, "清除全部", async () => {
          await this.plugin.clearReviewReceipts("all");
          new Notice("全部复核标记已清除。", 5000);
          this.display();
        }).open();
      }));

    new Setting(containerEl)
      .setName("数据与卸载")
      .setDesc("卸载插件不会删除章节、人物、伏笔或 order。作品索引与 Bases 也是普通 Markdown/YAML。");
  }
}
