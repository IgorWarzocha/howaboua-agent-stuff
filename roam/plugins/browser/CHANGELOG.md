# Changelog

## Unreleased

- Choose a permitted Roam machine independently of the code environment. The Browser pane follows the agent’s tab. Take control to pause automation, then return to the agent’s tab.

- Target a tab by `ref_id` instead of acting on the pane selection. Read snapshots with `open` and run JavaScript with `evaluate`.
- Open tabs in the background, inspect ownership, fill forms, press shortcuts, wait for page changes and inspect resource timings. Continue large results without repeating the action.

## [0.1.0]

### Added

- CDP browser tools (`tabs`, `navigate`, `snapshot`, `click`, `type`, `eval`, `screenshot`) and interactive screencast side pane.
- Settings for CDP endpoint, optional browser launch command, profile directory, headless mode, timeout, and screencast FPS.
