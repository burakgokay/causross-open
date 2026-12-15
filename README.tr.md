# causross: verine dokunan kod

[causross](https://causross.com), uygulamandaki bir hataya hangi değişikliğin (bir migration, bir deploy, bir ortam değişkeni, silinen bir RLS politikası) yol açtığını bulur. Bunun için hata loglarını, veritabanının yapısını ve uygulamanın kendisi hakkında bildirdiklerini okur. Bu depoda verine dokunan parçalar var; hiçbir şeyi bağlamadan önce okuyabilirsin.

[English](README.md)

| Dosya | Ne işe yarar |
|---|---|
| [filter/mask.ts](filter/mask.ts) | Log mesajlarından satır değerlerini silen filtre. Her projede açıktır, kapatma düğmesi yoktur. |
| [queries/queries.sql](queries/queries.sql) | Supabase OAuth ile bağlanan bir veritabanında çalıştırdığımız bütün SQL sorguları. |
| [install/install.sql](install/install.sql) | Supabase hesabını bağlamak istemezsen kendin çalıştırdığın betik. |
| [install/uninstall.sql](install/uninstall.sql) | O betiğin kurduğu her şeyi kaldırır. pg_net ve pg_cron eklentileri açık kalır. |
| [nextjs/src](nextjs/src) | Uygulamanın içinde çalışan `@causross/nextjs` paketi. Gönderebileceği her şey [index.ts](nextjs/src/index.ts) içindeki `Report` tipinde. |

Bu dosyalar canlıdaki kodumuzdan üretilir. Sebebi bulan motor açık kaynak değildir.

## Filtre

```
Key (full_name)=(Ada Lovelace) already exists.   →  Key (full_name)=([value]) already exists.
Failing row contains (7, Ada Lovelace, null).    →  Failing row contains ([values]).
/rest/v1/users?full_name=eq.Ada                  →  /rest/v1/users?full_name=eq.[value]
```

Bu kalıplarda değeri neye benzediğine göre değil, durduğu yere göre sileriz; bir isim de e-posta adresi gibi silinir. E-posta adresleri, kart numaraları, JWT'ler, yaygın API anahtarları ve UUID'ler mesajın neresinde olursa olsun gizlenir.

**Yakalayamadığı:** uygulamanın ya da veritabanı fonksiyonunun kendi yazdığı mesajdaki isimler, örneğin `Ayşe için sipariş bulunamadı`. Kendi hata mesajlarına kullanıcı bilgisi yazma.

Filtre, log satırı sunucumuza ulaştığında, herhangi bir şey saklanmadan ya da gösterilmeden önce çalışır. Tarayıcında denemek için: [causross.com/tr/security](https://causross.com/tr/security).

Testleri Node 23.6 ya da üstüyle çalıştır:

```
npm test
```

## Paket

`@causross/nextjs` uygulamanın içinde çalışır, bu yüzden tamamı burada. Bildirdikleri:

- hangi sürümün çalıştığı (commit ve deploy, barındırma servisinin kendi değişkenlerinden);
- `check` listesine yazdığın ortam değişkenleri için: var, boş ya da yok; değeri asla;
- hatalı istekler: yöntem, adres kalıbı (`/orders/[id]`, gerçek adres asla), durum kodu ve temizlenmiş hata;
- dakikalık hatalı ve başarılı istek sayıları.

İstek gövdesini, başlıkları, çerezleri, SQL metnini ve sorgu parametrelerini hiç okumaz. `preview: true` ile göndereceğini ekrana yazar, hiçbir şey göndermez. Yalnızca canlı ortamda çalışır; `CAUSROSS_KEY` yoksa hiçbir şey yapmaz.

## Kendin kontrol et

Sorgular için sözümüze güvenmek zorunda değilsin. Supabase, veritabanında çalışan sorguların kaydını kendisi tutar; nasıl bakacağını [güvenlik sayfasında](https://causross.com/tr/security#kendin-kontrol-et) anlatıyoruz.

Henüz bağımsız bir güvenlik denetiminden geçmedik. Geçtiğimizde güvenlik sayfasında yazacağız.

## Açık mı buldun?

Filtreden kaçan bir değer ya da bir güvenlik sorunu bulursan destek@causross.com adresine yaz. Herkese açık bir issue'ya gerçek kullanıcı verisi koyma.

## Lisans

[MIT](LICENSE)
