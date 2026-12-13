# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Desktop application (Windows first): Rust core, Tauri 2 layer and a React 19 + TypeScript + Vite + Tailwind 4 interface with shadcn/ui (Radix) components and Zustand state. The interface runs in WebView2; in a normal browser it works as a mockup with made-up data (`ui/`).

## Users

People with motor difficulties in the upper limbs (e.g. tetraplegia), **without cognitive difficulties**, who play with a mouth-operated controller (sip/puff + joystick). They will use the controller itself as a mouse to operate the app before going into the game. In v1 the person testing it is the developer, with a normal mouse. Normal desktop density: no giant buttons.

## Product Purpose

Configurator for the adaptive controller (an open replica of the QuadStick FPS): choose what each puff, sip, the joystick and the lip do, adjust the sensitivity while watching the pressure live, try the changes on the controller before saving, and save the profile in its memory. It replaces the bench web page (`firmware/web/config.html`) and the QuadStick spreadsheets. Success: configuring the controller does not require knowing how to program spreadsheets or depending on outside support.

## Positioning

An open alternative to a product that costs between €970 and €2,500 in Europe, with its own desktop configuration tool, no network and no telemetry, that reads the existing QuadStick CSV profiles and does not depend on WebSerial/Chrome.

## Operating Context

It opens on the PC with the controller plugged in by USB (it can be plugged and unplugged with the app open). Games are listed from the installed Steam. Each profile belongs to one game; changes are applied live in the controller's memory and “Save” writes them to flash (without the controller, it offers to save the profile on the PC alone); “Discard”, closing or unplugging return the last saved state. The controller stores up to 5 profiles, one per slot. Importable profiles: QuadStick CSV/`.xlsx`. Simulated mode without a controller: `--simulated`.

## Capabilities and Constraints

- Detects the controller, its firmware and whether it is compatible; warns about test or incompatible firmware.
- Per-game profile editor, with live pressure and advanced settings (sensors, joystick, auto-zero).
- Profiles by slot (5), configurable side-tube gesture.
- No network and no telemetry. Only one window at a time.
- No installer and no automatic update in v1; a standalone `.exe`.
- The firmware's mouse mode is out of v1.
- Interface in Spanish; translations in progress (language decision not closed here).

## Brand Commitments

The product **cannot be called QuadStick**; the name is yet to be decided (it is fine to say “compatible with QuadStick profiles”). There is no confirmed visual identity.

## Evidence on Hand

Specification and acceptance criteria in `docs/superpowers/specs/2026-10-25-app-configuracion-design.md`; protocol in `PROTOCOL.md`; mockup and demo data in `ui/src/api/demo.ts`. There are no testimonials, user metrics or customers: do not invent them.

## Product Principles

1. What you see is what the controller is really doing: the threshold logic lives only in the firmware.
2. Try before saving: nothing changes in flash without an explicit “Save”; looking does not modify.
3. Usable with the controller itself as an imprecise pointer, with no data loss from a wrong click.
4. Private and dependency-free: no network, no telemetry, no account.
5. Compatible with the existing ecosystem (QuadStick CSV profiles) without redistributing third-party content.

## Accessibility & Inclusion

Designed for an imprecise pointer (the controller itself as a mouse): generous click and focus targets, confirmations for destructive actions, no time limits. WCAG 2.2 AA at minimum.
