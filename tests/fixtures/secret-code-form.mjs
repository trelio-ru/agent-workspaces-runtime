// A local copy of the observed structure only. No third-party assets or
// scripts, no access to any provider. The fixture reports geometry before
// input, and only a verdict after auto-submit, never the entered value.
export const codeForm = (extra = '') => `<!doctype html><meta charset="utf-8">
  <style>input { box-sizing:border-box; width:44px; height:50px; margin:6px }</style>
  <form method="post" id="challenge">
    <div data-tid="CodeInput__Input">${'<label><input type="text" maxlength="1" inputmode="numeric"></label>'.repeat(4)}</div>
    ${extra}
  </form>
  <script>
  const edits = [...document.querySelectorAll('label input')];
  const report = () => {
    const centers = edits.map(e => {
      const r = e.getBoundingClientRect();
      return [Math.round(r.left+r.width/2), Math.round(r.top+r.height/2)].join(',');
    });
    fetch('/geometry', {method:'POST',body:'centers:'+innerWidth+'x'+innerHeight+':'+centers.join(';')});
  };
  // Chrome can create the WebArea before adding its toolbar. Observe
  // the settled empty viewport, as a caller would after loading the tab.
  let timer;
  const settled = () => { clearTimeout(timer); timer = setTimeout(report, 750); };
  addEventListener('resize', settled);
  requestAnimationFrame(settled);
  let inputs = 0;
  document.querySelector('form').oninput = event => {
    inputs++;
    const next = edits[edits.indexOf(event.target)+1];
    if (next) next.focus();
    if (edits.every(e => e.value.length === 1)) {
      const ok = inputs === 4 && edits.map(e => e.value).join('') === '0731';
      fetch(ok ? '/accepted' : '/rejected', {method:'POST'});
      document.body.innerHTML = ok ? '<main id="account">Signed in</main>' : 'Rejected';
    }
  };
  </script>`;
