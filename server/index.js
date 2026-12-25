
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { makeApp } from './app.js';

const db = new pg.Pool({
  connectionString: process.env.DATABASE_URL
});

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_PUBLISHABLE_KEY
);

const getUser = async (token) =>
  (await supabase.auth.getUser(token)).data.user;

const port = process.env.PORT || 4000;

makeApp(db, getUser).listen(port, () =>
  console.log('API running on ' + port)
);
