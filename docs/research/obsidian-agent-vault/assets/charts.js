(function () {
  var style = getComputedStyle(document.documentElement);
  var accent = style.getPropertyValue('--accent').trim();
  var accent2 = style.getPropertyValue('--accent2').trim();
  var ink = style.getPropertyValue('--ink').trim();
  var muted = style.getPropertyValue('--muted').trim();
  var rule = style.getPropertyValue('--rule').trim();

  // --- Chart: 相关仓库星标数（GitHub REST API，2026-12-10 快照） ---
  var el = document.getElementById('chart-stars');
  if (el && window.echarts) {
    var rows = [
      ['obsidianmd/obsidian-skills', 57748, 'agent'],
      ['tobi/qmd', 31968, 'agent'],
      ['AgriciDaniel/claude-obsidian', 17069, 'agent'],
      ['basicmachines-co/basic-memory', 4898, 'agent'],
      ['MarkusPfundstein/mcp-obsidian', 4573, 'agent'],
      ['SamurAIGPT/llm-wiki-agent', 3776, 'agent'],
      ['coddingtonbear/obsidian-local-rest-api', 3270, 'agent'],
      ['ballred/obsidian-claude-pkm', 1905, 'agent'],
      ['bitbonsai/mcpvault', 1748, 'agent'],
      ['kevboh/longform', 968, 'novel'],
      ['nolebase/nolebase', 635, 'agent'],
      ['PixeroJan/obsidian-storyline', 345, 'novel'],
      ['HatanoChihiro/obsidian-webnovel-assistant', 280, 'novel'],
      ['jessepinkman9900/claude-second-brain', 194, 'agent'],
      ['palchung/obsidian-novelsmith', 7, 'novel']
    ];

    var names = rows.map(function (r) { return r[0]; }).reverse();
    var values = rows.map(function (r) { return r[1]; }).reverse();
    var groups = rows.map(function (r) { return r[2]; }).reverse();

    var chart = echarts.init(el, null, { renderer: 'svg' });
    chart.setOption({
      animation: false,
      grid: { left: 12, right: 72, top: 34, bottom: 28, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        appendToBody: true,
        valueFormatter: function (v) { return Number(v).toLocaleString('en-US') + ' stars'; }
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 12,
        textStyle: { color: muted, fontSize: 12 },
        data: ['知识库 / Agent 侧', '小说创作侧']
      },
      xAxis: {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: rule } },
        axisLabel: { color: muted, fontSize: 11 }
      },
      yAxis: {
        type: 'category',
        data: names,
        axisLine: { lineStyle: { color: rule } },
        axisTick: { show: false },
        axisLabel: { color: ink, fontSize: 11 }
      },
      series: [
        {
          name: '知识库 / Agent 侧',
          type: 'bar',
          barMaxWidth: 18,
          data: values.map(function (v, i) { return groups[i] === 'agent' ? v : null; }),
          itemStyle: { color: accent, borderRadius: [0, 3, 3, 0] },
          label: {
            show: true,
            position: 'right',
            color: muted,
            fontSize: 11,
            formatter: function (p) { return Number(p.value).toLocaleString('en-US'); }
          }
        },
        {
          name: '小说创作侧',
          type: 'bar',
          barMaxWidth: 18,
          data: values.map(function (v, i) { return groups[i] === 'novel' ? v : null; }),
          itemStyle: { color: accent2, borderRadius: [0, 3, 3, 0] },
          label: {
            show: true,
            position: 'right',
            color: muted,
            fontSize: 11,
            formatter: function (p) { return Number(p.value).toLocaleString('en-US'); }
          }
        }
      ]
    });
    window.addEventListener('resize', function () { chart.resize(); });
  }
})();
