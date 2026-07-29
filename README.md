# App Analyzer

Açık kaynak web sitesi ve uygulama denetçisi. Erişilebilirlik, güvenlik, performans ve HTML kalitesini uluslararası standartlara göre analiz eder; detaylı rapor, ekran görüntüsü ve video kaydı üretir.

**Demo:** [bud.bdigital.ist](https://bud.bdigital.ist)

---

## Denetim Standartları

### WCAG 2.2 Level A/AA — Erişilebilirlik

Sayfanın görme, işitme ve motor engelli kullanıcılar için erişilebilirliğini ölçer. Deque axe-core motoru ile otomatik WCAG 2.x A/AA kural taraması yapılır. Ek olarak DOM yapısal kontrolleriyle dil tanımı, başlık hiyerarşisi, görsel alt metni ve form etiketi gibi temel erişilebilirlik unsurları doğrulanır.

**Referans:** W3C Recommendation — Web Content Accessibility Guidelines 2.2

### OWASP Secure Headers / ASVS — Güvenlik

HTTPS ve güvenlik başlıklarıyla clickjacking, XSS ve veri sızıntısı riskini kontrol eder. HTTP yanıt başlıkları incelenerek Strict-Transport-Security, X-Content-Type-Options, X-Frame-Options, Content-Security-Policy ve Referrer-Policy varlığı ve doğruluğu değerlendirilir.

**Referans:** OWASP Secure Headers Project, ASVS V14 Configuration

### Web Vitals — Performans

Sayfanın ne kadar hızlı hissedildiğini ölçer. Navigation Timing ve Paint Timing API'leri üzerinden FCP (First Contentful Paint), TTFB (Time to First Byte) ve DOM boyutu sinyalleri toplanır. Sonuçlar web.dev / Chrome UX Report eşiklerine (Good / Needs Improvement / Poor) göre değerlendirilir.

**Referans:** web.dev Core Web Vitals

### HTML Living Standard — Belge Kalitesi

Belge başlığı, dil tanımı, viewport meta, karakter seti ve diğer temel HTML meta verilerini doğrular. WHATWG HTML spesifikasyonuna göre sayfa yapısı kalitesi kontrol edilir.

**Referans:** WHATWG HTML — Document Metadata & Outlining

### ISO/IEC 25010 — Yazılım Kalite Modeli

Tüm denetim bulgularını ISO/IEC 25010 yazılım kalite modeline (SQuaRE) göre performans verimliliği, güvenlik, erişilebilirlik ve kullanılabilirlik karakteristiklerine eşler. Raporun genel sağlık skoru bu eşlemeyi yansıtır.

**Referans:** ISO/IEC 25010 — Systems and Software Quality Requirements and Evaluation

---

## Üretilen Çıktılar

| Çıktı | Açıklama |
|-------|----------|
| **Sağlık Skoru** | 0–100 arası ağırlıklı genel puan. 90+ Sağlam, 70–89 İyileştirilebilir, 40–69 Dikkat Gerektirir, <40 Öncelikli İyileştirme. |
| **Sayfa Bazlı Bulgular** | Her sayfa için Kritik / Öneri / Uygun olarak sınıflandırılmış detaylı bulgular. |
| **Ekran Görüntüsü** | Her sayfa için tam sayfa ve above-fold ekran görüntüleri. |
| **Video Kaydı** | Masaüstü (1440×900) veya mobil (390×844 iPhone) viewport'unda tüm sayfaların akıcı kaydırmalı video kaydı. |
| **Rapor** | HTML formatında detaylı denetim raporu; standart bazlı kriter sonuçları, gözlemler ve kabul gerekçeleri. |

---

## Özellikler

- **Uygulama modu:** E-posta/şifre ile giriş yaparak SaaS uygulamalarını denetler
- **Açık site modu:** Giriş gerektirmeden herhangi bir web sitesini analiz eder
- **Otomatik ekran keşfi:** Link crawler ile uygulamadaki tüm sayfaları otomatik bulur
- **Canlı önizleme:** Analiz sırasında gerçek zamanlı ekran önizlemesi
- **Mobil ve masaüstü:** iPhone (390×844) ve masaüstü (1440×900) viewport desteği
- **Video kaydı:** Sayfalar arası akıcı geçiş ve kaydırmalı video üretimi

---

## Hızlı Başlangıç

```bash
# Bağımlılıkları kur
npm install

# Playwright Chromium'u indir
npx playwright install chromium

# Geliştirme sunucusunu başlat
npm run dev
```

Tarayıcıda [http://localhost:3000](http://localhost:3000) adresini aç.

---

## Docker ile Çalıştırma

```bash
# Build ve başlat
docker compose up -d --build

# Logları izle
docker compose logs -f app-analyzer
```

Uygulama [http://localhost:3100](http://localhost:3100) adresinde çalışır.

---

## VPS Deploy

```bash
# Gerekli Python paketleri
pip install paramiko python-dotenv

# .env.local dosyasına VPS bilgilerini ekle
# VPS_IP=...
# VPS_USER=root
# VPS_PASSWORD=...

# Deploy
python docs/deploy/deploy.py

# Temiz deploy (eski container/image sil + yeniden kur)
python docs/deploy/deploy.py --clean
```

---

## Ortam Değişkenleri

| Değişken | Varsayılan | Açıklama |
|----------|-----------|----------|
| `APP_MODE` | `local` | `local`: geçmiş görünür. `public`: geçmiş gizli, otomatik temizlik aktif. |

---

## Teknoloji

- Next.js 16, React 19, TypeScript
- Playwright (Chromium)
- axe-core (erişilebilirlik taraması)
- Framer Motion (UI animasyonları)
- Tailwind CSS

---

## Lisans

MIT — [Bdigital.ist](https://bdigital.ist)
