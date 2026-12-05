# Themes

**Settings → Appearance → Theme** sets the app's palette. LearnHarness has two
themes, both taken from the Claude desktop app:

- **Claude Dark** (default): a warm charcoal page (`#262624`), a lighter surface
  (`#30302e`), cream text and a clay accent (`#d97757`).
- **Claude Light**: a cream page (`#faf9f5`), a slightly deeper cream surface
  (`#f0eee6`), dark warm text and the same clay accent.

The native window background follows the effective background, including your
override; native control symbols choose a contrasting ink. Mermaid diagrams follow
the theme's light/dark mode. Generated figures keep their own colors and existing
inversion controls. Plugins that use the app's CSS tokens inherit them;
plugin-specific palettes and artwork are not rewritten.

A settings record that still names a preset from an earlier version keeps working:
the light presets (Catppuccin Latte, Rosé Pine Dawn, Ivory, Pastel) render as
Claude Light, every other one as Claude Dark. The next appearance save stores the
Claude id. Theme files imported in earlier versions are no longer read; they stay
on disk untouched.

## Interface style

The interface follows the Claude desktop app and the Claude design notes in
[awesome-design-md](https://github.com/VoltAgent/awesome-design-md). There is no
other style to pick.

- Type: Inter for chrome, reading text and session names (Chinese in Noto Sans SC,
  then Microsoft YaHei / PingFang SC); dialog and start-screen titles in Source
  Serif 4 Regular with Noto Serif SC for Chinese; code in JetBrains Mono. All
  Latin faces are bundled at build time.
- Labels are sentence case. Session titles sit in the top bar at 14px.
- Surfaces are separated by a tone step, not lines or shadows: the sidebar is one
  tone off the page, the composer one tone the other way (white on Claude Light).
  Only menus, popovers and dialogs cast a shadow.
- The clay accent marks primary actions (Send, Submit, Start) with white text.
  Buttons and inputs use 8px corners, floating cards 12px, the composer 20px.
- An empty new session shows its title and the composer together near the middle
  of the window; the first message opens the session with the composer at the
  bottom.

The rules live in `app/claude-style.css`, scoped under `html.lh-style-claude`,
which the root layout always sets.

## Overriding single colors

The **Colors** block under the theme cards has one field per theme color. A filled
field wins over the active theme; an empty field uses the theme's value, shown in
its hint. Overrides are kept when you switch themes, so a background you like
survives a change of palette. **Reset all** clears every override.

`background`, `bold` and `italic` keep their pre-theme settings keys
(`appearance.background`, `mdRendering.boldColor`, `mdRendering.italicColor`), so
values set in older versions keep working.

| Key | Where it shows |
|---|---|
| `background` | Page background |
| `surface` | Cards, popovers, inputs; hover states derive from it |
| `border` | Borders and input outlines |
| `text` | Body text |
| `textMuted` | Secondary text and hints |
| `accent` | Primary actions, focus rings, toggles |
| `bold` | **Bold** text in lessons |
| `italic` | *Italic* text in lessons |
| `code` | Inline `code` in lessons |
| `error` | Errors, wrong answers, destructive actions |
| `success` | Correct answers, connected states |
| `warning` | Warnings and partial states |
