# causross: the code that touches your data

[causross](https://causross.com) finds which change (a migration, a dropped RLS policy, a deploy) caused an error in a Supabase + Vercel app. To do that it reads your error logs and your database's structure. This repository holds the parts that touch your data, so you can read them before you connect anything.

[Türkçe](README.tr.md)

| File | What it is |
|---|---|
| [filter/mask.ts](filter/mask.ts) | The filter that removes row values from log messages. It is on for every project and has no off switch. |
| [queries/queries.sql](queries/queries.sql) | Every SQL query we run on a database connected with Supabase OAuth. |
| [install/install.sql](install/install.sql) | The script you run yourself if you'd rather not connect your Supabase account. |
| [install/uninstall.sql](install/uninstall.sql) | Removes everything that script created. The pg_net and pg_cron extensions stay enabled. |

These files are generated from our production code. The engine that works out the cause is not open source.

## The filter

```
Key (full_name)=(Ada Lovelace) already exists.   →  Key (full_name)=([value]) already exists.
Failing row contains (7, Ada Lovelace, null).    →  Failing row contains ([values]).
/rest/v1/users?full_name=eq.Ada                  →  /rest/v1/users?full_name=eq.[value]
```

In these shapes a value is removed because of where it stands, so a name goes as surely as an e-mail address. E-mail addresses, card numbers, JWTs, common API keys and UUIDs are hidden anywhere in a message.

**What it can't catch:** a name in a message your own app or database function wrote, such as `No order found for Ada`. Keep user data out of your own error messages.

The filter runs on our servers when a log row arrives, before anything is stored or shown. You can try it in your browser at [causross.com/en/security](https://causross.com/en/security).

Run its tests with Node 23.6 or later:

```
npm test
```

## Check it yourself

You don't have to take our word for the queries. Supabase keeps its own record of what runs on your database, and [the security page](https://causross.com/en/security#check-it-yourself) shows how to read it.

No independent security audit has been done yet. When one has, the security page will say so.

## Found a hole?

If a value gets past the filter, or you find a security problem, write to destek@causross.com. Please don't post real user data in a public issue.

## License

[MIT](LICENSE)
