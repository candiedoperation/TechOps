# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

## What This Is

A Bolt for Python template app used to build custom steps for Workflow Builder.

## Slack Plugin

To install the Slack plugin for your coding agent, follow [Claude Code, Codex, Cursor, and Other Coding Agents](./README.md#claude-code-codex-cursor-and-other-coding-agents) in the README.

## Before you finish

Run `ruff check .`, `ruff format --check .`, and `pytest`. CI runs the same on every PR.

## Code Style

- Document every module, class and method with a docstring that says what it does and why it exists. Use the epytext tags `@param name:`, `@return:` and `@raise ExceptionType:` where they apply.
- Add a short inline comment above any line that is not obvious (regular expressions, decorators and closures, error mapping, framework callbacks that rely on parameter names).
- Keep comments about what the code does and why. Put the history of a change in the PR description instead.
- When a change adds or alters a table, column, index, constraint or foreign key, update `DATABASE.md` and add a migration in `migrations/`.
