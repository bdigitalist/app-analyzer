# Bdigi Uygulama Denetçisi — System Overview v1.0

**Product:** Bdigi Uygulama Denetçisi (`App-analyzer`)  
**Type:** Internal analysis platform (Micro SaaS / ops tool)  
**Status:** FAZ 0–1 bootstrap  
**Last updated:** 2026-07-17

## Purpose

Web üzerinden hedef uygulamaya (ör. Sporspec admin) login olup sayfa taraması yapan, bulgu + screenshot üreten ve görsel rapor sunan izole BDIGI ürünü.

## Isolation

- Dizin: `BDIGI/App-analyzer/`
- Sibling ürünlerden import yok
- Audit motoru bu repoda kopyalanmış kod (Website-Video-Capture’dan taşındı)
- Run çıktıları: `data/runs/` (gitignore)

## Stack

- Next.js 16 App Router
- React 19
- Tailwind CSS 4
- Playwright (sunucu tarafı tarayıcı otomasyonu)

## Core flow

1. UI’dan hedef URL + credentials
2. **Keşfet** (login + nav link crawl) veya manuel path ekle
3. Test / Video modu + seçili ekranlar
4. `POST /api/runs` → arka planda audit veya video
5. Progress polling + rapor / video oynatıcı

## Audit standards (v1.1)

Her sayfada şu katmanlar çalışır:

- Smoke: HTTP, console/page error, network failure, DOM hata metni
- Explore: kaydırma + güvenli etkileşim
- **WCAG 2.1/2.2 AA** (axe-core)
- HTML/A11y: title, lang, h1, heading order, alt, labels, control names
- Security headers: HTTPS, CSP, XFO, nosniff, Referrer-Policy
- Performance signals: FCP, TTFB, DOM size

Bu bir tam manuel QA / pentest yerine geçmez; otomatize edilebilir uluslararası kontrolleri üretir.

Varsayılan ürün rotası yoktur; Sporspec vb. sabit liste yok.

## Artifact storage

```
data/projects/{proje-host}/{YYYYMMDD-HHMMSS-mmm}/
  run.json
  report.json
  live.jpg
  screenshots/
  capture-desktop.webm   # video modunda
```

Örnek: `data/projects/sporspec.net/20260717-160312-421/`

Aynı proje tekrar tarandığında aynı proje klasörü altına yeni tarih-saat dizini açılır.

## Non-goals (v1)

- Multi-tenant SaaS auth
- CI cloud runner
- Yazma senaryoları (mutate)
- Cross-product shared packages
