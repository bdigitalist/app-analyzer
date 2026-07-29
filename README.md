# App Analyzer

[![License: MIT](https://img.shields.io/badge/Lisans-MIT-green.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Playwright](https://img.shields.io/badge/Playwright-Chromium-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev/)
[![Docker](https://img.shields.io/badge/Docker-Destekli-2496ED?logo=docker&logoColor=white)](Dockerfile)
[![Açık Kaynak](https://img.shields.io/badge/Açık%20Kaynak-Evet-brightgreen)]()

<p align="center">
  <img src="public/bud-ss.png" alt="App Analyzer ekran görüntüsü" width="900" />
</p>

Web sitelerini ve SaaS uygulamalarını erişilebilirlik, güvenlik, performans ve HTML kalitesi açısından denetleyen açık kaynak analiz aracı. Playwright ile gerçek bir tarayıcı üzerinden sayfa sayfa tarama yapar; her sayfaya ait bulguları uluslararası standartlara göre skorlar, HTML rapor, ekran görüntüsü ve video kaydı üretir.

Giriş gerektiren uygulamaları (e-posta/şifre ile oturum açarak) denetleyebildiği gibi, herhangi bir açık web sitesini de kimlik doğrulaması olmadan analiz edebilir.

**Demo:** [bud.bdigital.ist](https://bud.bdigital.ist)

---

## Mimari Genel Bakış

```mermaid
flowchart TD
    UI["Tek Sayfa Arayüzü"] -->|URL + yapılandırma| API["Next.js API Katmanı"]
    API --> Discover["Sayfa Keşfetme<br/>(Link Crawler)"]
    API --> RunEngine["Denetim Motoru"]
    API --> VideoEngine["Video Motoru"]

    Discover -->|rota listesi| RunEngine
    Discover -->|rota listesi| VideoEngine

    RunEngine --> Playwright["Playwright Chromium"]
    VideoEngine --> Playwright

    Playwright --> DOMChecks["HTML / WCAG<br/>Yapısal Kontrol"]
    Playwright --> AxeScan["axe-core<br/>WCAG 2.x Tarama"]
    Playwright --> SecurityChecks["OWASP<br/>HTTP Başlık Analizi"]
    Playwright --> PerfChecks["Web Vitals<br/>FCP / TTFB / DOM"]
    Playwright --> Screenshots["Ekran Görüntüsü"]

    DOMChecks --> ScoreEngine["Skor Motoru<br/>ISO 25010 Eşleme"]
    AxeScan --> ScoreEngine
    SecurityChecks --> ScoreEngine
    PerfChecks --> ScoreEngine

    ScoreEngine --> Report["HTML Rapor"]
    Screenshots --> Report
    VideoEngine --> VideoFile["Video Kaydı"]
```

---

## Denetim Akışı

Bir URL'nin sisteme girişinden rapor oluşumuna kadar geçen adımlar:

1. Kullanıcı hedef URL'yi ve mod seçimini (uygulama/açık site) girer
2. **Sayfa keşfetme:** Playwright başlatılır, hedef siteye gidilir (gerekirse oturum açılır), BFS tabanlı link crawler ile erişilebilir sayfalar bulunur
3. **Rota onaylama:** Bulunan rotalar kullanıcıya sunulur; istenmeyen sayfalar çıkarılabilir
4. Her sayfa için sırayla:
   - Sayfa yüklenir, DOM stabilizasyonu beklenir
   - **axe-core taraması** çalıştırılır (WCAG 2.x A/AA kuralları)
   - **HTTP yanıt başlıkları** incelenir (HSTS, CSP, X-Frame-Options vb.)
   - **Performans metrikleri** toplanır (Navigation Timing API)
   - **HTML yapısal kontroller** yapılır (başlık, dil, meta, form etiketi)
   - Tam sayfa ve above-fold **ekran görüntüsü** alınır
5. **Skor hesaplama:** Tüm bulgular ağırlıklı formüle göre 0–100 arası skora dönüştürülür; ISO/IEC 25010 kalite karakteristiklerine eşlenir
6. **Rapor üretimi:** Sayfa bazlı bulgular, kriter sonuçları ve genel sağlık skoru içeren HTML rapor oluşturulur

Video modunda 4. adımda analiz yerine akıcı kaydırmalı ekran videosu kaydedilir.

---

## Denetim Standartları

### WCAG 2.2 Level A/AA

Deque axe-core motoru ile otomatik WCAG 2.x A/AA kural taraması. Ek olarak DOM yapısı üzerinden dil tanımı, başlık hiyerarşisi, görsel alt metni ve form etiketi gibi yapısal erişilebilirlik kontrolleri.

**Yöntem:** axe-core + DOM yapısal kontroller
**Referans:** W3C Recommendation — Web Content Accessibility Guidelines 2.2

### OWASP Secure Headers / ASVS

HTTP yanıt başlıklarının incelenmesi: Strict-Transport-Security, X-Content-Type-Options, X-Frame-Options, Content-Security-Policy, Referrer-Policy varlık ve değer kontrolü.

**Yöntem:** HTTP yanıt başlığı analizi
**Referans:** OWASP Secure Headers Project, ASVS V14 Configuration

### Web Vitals

Navigation Timing ve Paint Timing API'leri üzerinden FCP (First Contentful Paint), TTFB (Time to First Byte) ve DOM boyutu sinyalleri. Sonuçlar web.dev eşiklerine göre değerlendirilir.

**Yöntem:** Navigation Timing & Paint Timing API
**Referans:** web.dev / Chrome UX Report eşikleri

### HTML Living Standard

Belge başlığı, dil tanımı, viewport meta, karakter seti ve diğer temel HTML meta verilerinin doğrulanması.

**Yöntem:** DOM / meta belge kalitesi kontrolleri
**Referans:** WHATWG HTML — Document Metadata & Outlining

### ISO/IEC 25010

Tüm denetim bulguları ISO/IEC 25010 yazılım kalite modeline (SQuaRE) göre performans verimliliği, güvenlik, erişilebilirlik ve kullanılabilirlik karakteristiklerine eşlenir.

**Referans:** ISO/IEC 25010 — Systems and Software Quality Requirements and Evaluation

---

## Neden App Analyzer?

| Özellik | App Analyzer | Lighthouse | WAVE | axe DevTools |
|---------|:---:|:---:|:---:|:---:|
| Oturum açarak uygulama denetimi | + | - | - | - |
| Çoklu sayfa otomatik tarama | + | - | - | - |
| axe-core WCAG taraması | + | + | + | + |
| OWASP güvenlik başlıkları | + | Kısmi | - | - |
| Video kaydı | + | - | - | - |
| Sayfa başı ekran görüntüsü | + | + | - | - |
| Ağırlıklı sağlık skoru | + | + | - | - |
| Self-hosted / açık kaynak | + | + | + | - |
| Tek komutla Docker deploy | + | - | - | - |

Temel fark: App Analyzer kimlik doğrulaması gerektiren SaaS uygulamalarında otomatik oturum açarak çoklu sayfa denetimi yapabilir. Diğer araçlar genellikle tek sayfa ve açık erişimli sitelerle sınırlıdır.

---

## Üretilen Çıktılar

| Çıktı | Açıklama |
|-------|----------|
| **Sağlık Skoru** | 0–100 arası ağırlıklı genel puan. 90+ Sağlam, 70–89 İyileştirilebilir, 40–69 Dikkat Gerektirir, <40 Öncelikli İyileştirme. |
| **Sayfa Bazlı Bulgular** | Her sayfa için Kritik / Öneri / Uygun olarak sınıflandırılmış detaylı bulgular. |
| **Ekran Görüntüsü** | Her sayfa için tam sayfa ve above-fold ekran görüntüleri. |
| **Video Kaydı** | Masaüstü (1440×900) veya mobil (390×844) viewport'unda tüm sayfaların akıcı kaydırmalı video kaydı. |
| **HTML Rapor** | Standart bazlı kriter sonuçları, gözlemler ve kabul gerekçelerini içeren detaylı denetim raporu. |

---

## Proje Yapısı

```
src/
  app/                        # Next.js sayfa ve API route'ları
    api/
      discover/               # Sayfa keşfetme endpoint'i
      runs/                   # Denetim/video koşu yönetimi
      live/                   # Canlı önizleme stream
      catalog/                # Rota kataloğu
  components/
    analyzer/                 # Tek sayfa analiz arayüzü (React)
  lib/
    analyzer/
      discover.ts             # BFS link crawler
      run.ts                  # Denetim motoru (sayfa başı analiz döngüsü)
      video-run.ts            # Video kayıt motoru
      standards.ts            # Standart kriter değerlendirmesi
      checks.ts               # DOM bulgu toplayıcıları
      axe-scan.ts             # axe-core WCAG taraması
      health-score.ts         # Ağırlıklı skor hesaplama
      methodology.ts          # Standart çerçeve tanımları
      report-html.ts          # HTML rapor üretici
      request-security.ts     # Rate limit, SSRF koruma, girdi doğrulama
      live-preview.ts         # Gerçek zamanlı önizleme yakalama
      cleanup.ts              # Geçici veri temizliği (public mod)
      store.ts                # Dosya tabanlı koşu veri deposu
public/                       # Statik dosyalar (logo, ikonlar)
```

---

## Kullanılan Teknolojiler

| Teknoloji | Görev |
|-----------|-------|
| **Next.js 16** | API route'ları ve React arayüzü için full-stack framework. Standalone output ile Docker uyumlu. |
| **React 19** | Tek sayfa analiz arayüzü. |
| **TypeScript** | Tip güvenliği; tüm analiz motoru ve API katmanı typed. |
| **Playwright** | Gerçek Chromium tarayıcısı üzerinden sayfa yükleme, DOM erişimi, ekran görüntüsü ve video kaydı. |
| **axe-core** | Deque tarafından geliştirilen WCAG 2.x A/AA otomatik erişilebilirlik tarama motoru. |
| **Framer Motion** | Arayüz animasyonları ve modal geçişleri. |
| **Tailwind CSS** | Utility-first CSS framework. |

---

## Tasarım Kararları

**Modüler analiz motoru:** Her denetim katmanı (axe taraması, güvenlik başlıkları, performans, HTML kontrolleri) bağımsız modüldür. Yeni bir standart eklemek için mevcut modüllere dokunmadan yeni bir kontrol fonksiyonu yazmak yeterlidir.

**Dosya tabanlı depolama:** Veritabanı bağımlılığı yok. Her koşu `data/projects/<site>/<timestamp>/` altında JSON ve asset olarak saklanır. Bu yaklaşım kurulumu basitleştirir ve tek komutla yedekleme/taşıma imkanı verir.

**Ayrık skor hesaplama:** Bulgular önce ham severity (pass/warn/fail) olarak toplanır, ardından ağırlıklı formül ile 0–100 arası skora dönüştürülür. Ağırlıklar kritik bulguların skoru düşürme etkisini artırarak az sayıda pass ile skoru yapay olarak yükseltmeyi önler.

**Canlı önizleme:** Analiz sırasında Playwright sayfasının görüntüleri periyodik olarak base64 frame'e dönüştürülür ve SSE ile istemciye aktarılır. Kullanıcı analiz ilerlemesini gerçek zamanlı izleyebilir.

---

## Hızlı Başlangıç

```bash
npm install
npx playwright install chromium
npm run dev
```

Tarayıcıda [http://localhost:3000](http://localhost:3000) adresini aç.

---

## Docker ile Çalıştırma

```bash
docker compose up -d --build
docker compose logs -f app-analyzer
```

Uygulama [http://localhost:3100](http://localhost:3100) adresinde çalışır.

---

## Ortam Değişkenleri

| Değişken | Varsayılan | Açıklama |
|----------|-----------|----------|
| `APP_MODE` | `local` | `local`: geçmiş görünür. `public`: geçmiş gizli, otomatik temizlik aktif. |

---

## Yol Haritası

- [ ] PDF rapor dışa aktarım
- [ ] JSON çıktı formatı
- [ ] CI/CD entegrasyonu (CLI modu, exit code ile başarısızlık bildirimi)
- [ ] Zamanlanmış periyodik denetim
- [ ] Çoklu tarayıcı desteği (Firefox, WebKit)
- [ ] Lighthouse skor karşılaştırması
- [ ] Webhook bildirimleri

---

## Katkı

Katkılara açığız. Hata bildirimi, özellik önerisi veya kod katkısı için GitHub Issues kullanabilirsiniz.

1. Repoyu fork edin
2. Özellik dalında çalışın (`git checkout -b feature/yeni-ozellik`)
3. Değişikliklerinizi commit edin
4. Pull request açın

---

## Sürümleme

Bu proje [Semantic Versioning](https://semver.org/) kullanır.

---

## Lisans

MIT — [Bdigital.ist](https://bdigital.ist)
