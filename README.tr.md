# causross: verine dokunan kod

[causross](https://causross.com), Supabase + Vercel uygulamandaki bir hataya hangi değişikliğin (bir migration, silinen bir RLS politikası, bir deploy) yol açtığını bulur. Bunun için hata loglarını ve veritabanının yapısını okur. Bu depoda verine dokunan parçalar var; hiçbir şeyi bağlamadan önce okuyabilirsin.

[English](README.md)

| Dosya | Ne işe yarar |
|---|---|
| [filter/mask.ts](filter/mask.ts) | Log mesajlarından satır değerlerini silen filtre. Her projede açıktır, kapatma düğmesi yoktur. |
| [queries/queries.sql](queries/queries.sql) | Supabase OAuth ile bağlanan bir veritabanında çalıştırdığımız bütün SQL sorguları. |
| [install/install.sql](install/install.sql) | Supabase hesabını bağlamak istemezsen kendin çalıştırdığın betik. |
| [install/uninstall.sql](install/uninstall.sql) | O betiğin kurduğu her şeyi kaldırır. pg_net ve pg_cron eklentileri açık kalır. |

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

## Kendin kontrol et

Sorgular için sözümüze güvenmek zorunda değilsin. Supabase, veritabanında çalışan sorguların kaydını kendisi tutar; nasıl bakacağını [güvenlik sayfasında](https://causross.com/tr/security#kendin-kontrol-et) anlatıyoruz.

Henüz bağımsız bir güvenlik denetiminden geçmedik. Geçtiğimizde güvenlik sayfasında yazacağız.

## Açık mı buldun?

Filtreden kaçan bir değer ya da bir güvenlik sorunu bulursan destek@causross.com adresine yaz. Herkese açık bir issue'ya gerçek kullanıcı verisi koyma.

## Lisans

[MIT](LICENSE)
