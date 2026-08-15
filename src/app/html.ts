const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

export const html = {
  escape: escapeHtml,

  page(title: string, content: string, script = ""): string {
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)} | Heritage Core</title>
    <style>
      :root { color-scheme: light; font-family: Arial, Helvetica, sans-serif; }
      body { margin: 0; background: #d9dde2; color: #17202a; }
      .topbar { background: #19324d; color: white; padding: 12px 24px; border-bottom: 5px solid #b69045; }
      .brand { font-size: 20px; font-weight: bold; letter-spacing: .4px; }
      .subbrand { font-size: 12px; opacity: .82; margin-top: 3px; }
      .shell { width: min(980px, calc(100% - 32px)); margin: 18px auto; background: white; border: 1px solid #8d99a6; box-shadow: 0 2px 8px rgba(0,0,0,.15); }
      .nav { background: #e7ebef; border-bottom: 1px solid #aeb7c1; padding: 8px 14px; font-size: 13px; }
      .nav a { color: #123f66; margin-right: 22px; font-weight: bold; }
      main { padding: 20px 24px 30px; min-height: 440px; }
      h1 { color: #19324d; font-size: 22px; margin: 0 0 16px; border-bottom: 2px solid #b69045; padding-bottom: 8px; }
      h2 { color: #254e70; font-size: 17px; }
      table.legacy { border-collapse: collapse; width: 100%; margin: 12px 0; }
      table.legacy th, table.legacy td { border: 1px solid #9ea8b2; padding: 9px; text-align: left; }
      table.legacy th { width: 220px; background: #edf0f3; font-size: 13px; }
      input, select { border: 1px inset #79838c; padding: 7px 8px; min-width: 260px; font: inherit; }
      button, .button { display: inline-block; border: 1px solid #102d48; background: #275d87; color: white; padding: 8px 14px; font-weight: bold; cursor: pointer; text-decoration: none; }
      button.secondary, .button.secondary { background: #65727d; }
      .notice { padding: 12px; margin: 12px 0; border: 1px solid; }
      .error { background: #fde8e8; border-color: #b83838; color: #762020; }
      .warning { background: #fff4d5; border-color: #b78619; color: #674b0e; }
      .success { background: #e5f4e8; border-color: #3e8951; color: #245631; }
      .muted { color: #5f6c77; font-size: 13px; }
      .actions { display: flex; gap: 10px; margin-top: 18px; }
      .modal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.52); display: grid; place-items: center; }
      .modal { width: min(480px, calc(100% - 48px)); background: white; border: 3px solid #19324d; padding: 20px; box-shadow: 0 8px 30px rgba(0,0,0,.4); }
      code { background: #eef1f4; padding: 2px 5px; }
    </style>
  </head>
  <body>
    <header class="topbar">
      <div class="brand">HERITAGE CORE PROCESSING</div>
      <div class="subbrand">Member Servicing Console • Training Environment</div>
    </header>
    <section class="shell">
      <nav class="nav">
        <a href="/members">Member Inquiry</a>
        <a href="/">Operations Home</a>
      </nav>
      <main>${content}</main>
    </section>
    ${script ? `<script>${script}</script>` : ""}
  </body>
</html>`;
  },
};
