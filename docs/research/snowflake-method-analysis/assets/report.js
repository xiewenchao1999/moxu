(function () {
  var selector = document.querySelector('.toc-mobile select');
  if (selector) {
    selector.addEventListener('change', function () {
      if (selector.value) window.location.hash = selector.value;
    });
  }

  if (window.mermaid) {
    var styles = getComputedStyle(document.documentElement);
    var accent = styles.getPropertyValue('--accent').trim();
    var accent2 = styles.getPropertyValue('--accent2').trim();
    var ink = styles.getPropertyValue('--ink').trim();
    var muted = styles.getPropertyValue('--muted').trim();
    var rule = styles.getPropertyValue('--rule').trim();
    var bg2 = styles.getPropertyValue('--bg2').trim();

    mermaid.initialize({
      startOnLoad: true,
      securityLevel: 'strict',
      theme: 'base',
      themeVariables: {
        fontFamily: 'WorkSans, Microsoft YaHei UI, sans-serif',
        fontSize: '14px',
        primaryColor: bg2,
        primaryTextColor: ink,
        primaryBorderColor: accent,
        lineColor: accent,
        secondaryColor: bg2,
        tertiaryColor: bg2,
        clusterBkg: 'transparent',
        clusterBorderColor: rule,
        edgeLabelBackground: bg2,
        textColor: muted,
        accent: accent2
      },
      flowchart: { htmlLabels: true, curve: 'basis' }
    });
  }
})();
