# InlineReader Dock Widget deployment

1) Copy this entire `inlinereader/` folder to:

```
/var/www/html/inlinereader/
```

2) Paste this into your site template:

```html
<link rel="stylesheet" href="/inlinereader/dock-widget/dock-widget.css">
<script type="module" src="/inlinereader/dock-widget/dock-widget.js"></script>
```

3) Optional: force the article root if your site has special markup:

```html
<link rel="stylesheet" href="/inlinereader/dock-widget/dock-widget.css">
<script type="module"
        src="/inlinereader/dock-widget/dock-widget.js"
        data-ir-root="main"></script>
```

Smoke test pages (after deploy):
- `/inlinereader/examples/dock/index.html`
- `/inlinereader/examples/embed/embed.html`
