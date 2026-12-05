// owns: root refs, event wiring, boot tail
// edit for: wiring, boot order

const $ = (id) => document.getElementById(id);

$("btn-layers").addEventListener("click", () => app.togglePanel());
$("btn-generate").addEventListener("click", () => app.generate());
$("btn-solve").addEventListener("click", () => app.solve());
$("panel-reopen").addEventListener("click", () => app.togglePanel(true));

window.addEventListener("resize", () => app.resize());

app.init($("canv"));
