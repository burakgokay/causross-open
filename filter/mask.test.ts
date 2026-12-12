import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scrubValues } from './mask.ts';

test('filter values in a URL go, the query keeps its shape', () => {
  assert.equal(
    scrubValues('GET | 403 | https://x.supabase.co/rest/v1/users?select=id,name&full_name=eq.Ada%20Lovelace&age=not.gt.30&order=id.desc | node'),
    'GET | 403 | https://x.supabase.co/rest/v1/users?select=id,name&full_name=eq.[value]&age=not.gt.[value]&order=id.desc | node',
  );
  assert.equal(scrubValues('/rest/v1/users?or=(name.eq.Ada,name.eq.Grace)'), '/rest/v1/users?or=[value]');
  assert.equal(scrubValues('/auth/v1/verify?token=abc123&type=signup'), '/auth/v1/verify?token=[value]&type=[value]');
  assert.equal(scrubValues('/rest/v1/orders?items.limit=5&limit=10'), '/rest/v1/orders?items.limit=5&limit=10');
});

test('values Postgres quotes back go, names of things stay', () => {
  const cases: [string, string][] = [
    ['Key (full_name)=(Ada Lovelace) already exists.', 'Key (full_name)=([value]) already exists.'],
    ['Key (name)=(Ada (the first) L) is not present in table "users".', 'Key (name)=([value]) is not present in table "users".'],
    ['Key (lower(name))=(ada) already exists.', 'Key (lower(name))=([value]) already exists.'],
    ['Failing row contains (7, Ada Lovelace, null, 0532 000 00 00).', 'Failing row contains ([values]).'],
    ['Failing row contains (7, Ada Lovelace, nul', 'Failing row contains ([values])'],
    ['invalid input syntax for type uuid: "Ada Lovelace"', 'invalid input syntax for type uuid: "[value]"'],
    ['invalid input value for enum order_status: "Ada"', 'invalid input value for enum order_status: "[value]"'],
    ['value "99999999999" is out of range for type integer', 'value "[value]" is out of range for type integer'],
    ['date/time field value out of range: "1815-99-10"', 'date/time field value out of range: "[value]"'],
  ];
  for (const [raw, want] of cases) assert.equal(scrubValues(raw), want);
  for (const keep of [
    'new row violates row-level security policy for table "cart_items"',
    'duplicate key value violates unique constraint "users_email_key"',
    'null value in column "name" of relation "users" violates not-null constraint',
    'permission denied for table invoices',
    'column profiles.avatar does not exist',
    'canceling statement due to statement timeout',
    'Could not find the function public.monthly_report(p_month) in the schema cache',
  ]) assert.equal(scrubValues(keep), keep);
});

test('e-mails, keys and card numbers go wherever they stand; plain numbers stay', () => {
  assert.equal(scrubValues('could not charge 4242 4242 4242 4242 for ada@example.com'), 'could not charge [card] for [email]');
  assert.equal(scrubValues('charged 4242424242424242'), 'charged [card]');
  assert.equal(scrubValues('job 4242424242424241 at 1765500000000'), 'job 4242424242424241 at 1765500000000');
});
