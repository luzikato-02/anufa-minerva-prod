# Object storage (Biznet Gio NEO)

Minerva keeps attachments (e.g. reed photos/PDFs) and nightly database dumps in a private
NEO Object Storage bucket through the `neo` disk in `config/filesystems.php`.

## Setup

1. In the NEO portal create a bucket (private) and copy the access key, secret key and REST endpoint.
2. Install the S3 driver once (commit the updated `composer.lock`):
   `composer require league/flysystem-aws-s3-v3:"^3.0"`
3. Fill `.env` on each server:

   ```
   NEO_ACCESS_KEY_ID=...
   NEO_SECRET_ACCESS_KEY=...
   NEO_BUCKET=minerva
   NEO_ENDPOINT=https://nos.wjv-1.neo.id
   NEO_REGION=idn
   NEO_USE_PATH_STYLE_ENDPOINT=true
   ```

   Files go under a folder named after `APP_ENV` (`production/…`, `development/…`), so dev and prod can
   share one bucket. Set `NEO_ROOT` to override. For local work without a bucket, set
   `ATTACHMENTS_DISK=local`.
4. Check the connection: `php artisan tinker --execute="Storage::disk('neo')->put('ping.txt','ok'); echo Storage::disk('neo')->get('ping.txt');"`

## Attachments

Register a model in `config/attachments.php` and add the `HasAttachments` trait:

```php
'types' => [
    'reed' => ['model' => App\Models\Reed::class, 'view' => 'reeds.view', 'edit' => 'reeds.manage'],
],
```

Routes (session auth):

| Method | URL | Permission |
|---|---|---|
| GET | `/attachments/{type}/{id}` | view — list, each with a 5‑minute signed `url` |
| POST | `/attachments/{type}/{id}` (`files[]`, up to 10; jpg/png/webp/pdf, 10 MB) | edit |
| GET | `/attachments/file/{attachment}` | view — redirects to a fresh signed URL |
| DELETE | `/attachments/file/{attachment}` | edit |

The bucket stays private; nothing is public-read.

## Database backups

`php artisan backup:database` runs `pg_dump --format=custom`, uploads to `backups/database/` and deletes
dumps older than `BACKUP_KEEP_DAYS` (default 30; the newest is always kept). It is scheduled daily at
02:00 WIB in production, which needs the scheduler cron on the server:

```
* * * * * cd /home/anufaroot/deploy/minerva-production && php artisan schedule:run >> /dev/null 2>&1
```

`pg_dump` must be installed on the server and match the PostgreSQL server's major version.

Restore:

```
php artisan tinker --execute="file_put_contents('/tmp/r.dump', Storage::disk('neo')->get('backups/database/minerva-YYYYmmdd-HHiiss.dump'));"
pg_restore --clean --if-exists --no-owner -d <database> /tmp/r.dump
```
