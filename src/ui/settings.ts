import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type MoxuPlugin from "../../main";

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

    new Setting(containerEl)
      .setName("数据与卸载")
      .setDesc("卸载插件不会删除章节、人物、伏笔、order 或导出文件。作品索引与 Bases 也是普通 Markdown/YAML。");
  }
}
