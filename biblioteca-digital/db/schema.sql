CREATE TABLE IF NOT EXISTS users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
  username TEXT NOT NULL UNIQUE CHECK (char_length(username) BETWEEN 3 AND 60),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'reader')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((role = 'admin' AND expires_on IS NULL) OR role = 'reader')
);

CREATE TABLE IF NOT EXISTS books (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 240),
  author TEXT NOT NULL CHECK (char_length(trim(author)) BETWEEN 1 AND 160),
  category TEXT NOT NULL DEFAULT 'Outros' CHECK (char_length(category) <= 80),
  pdf_url TEXT CHECK (pdf_url IS NULL OR pdf_url ~ '^https?://'),
  total_copies INTEGER NOT NULL DEFAULT 1 CHECK (total_copies BETWEEN 1 AND 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (title, author)
);

CREATE TABLE IF NOT EXISTS loans (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_id BIGINT NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
  reader_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  checked_out_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_on DATE NOT NULL,
  returned_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS loans_active_by_book ON loans(book_id) WHERE returned_at IS NULL;
CREATE INDEX IF NOT EXISTS loans_active_by_reader ON loans(reader_id) WHERE returned_at IS NULL;
CREATE INDEX IF NOT EXISTS loans_due_on ON loans(due_on) WHERE returned_at IS NULL;
CREATE INDEX IF NOT EXISTS books_title_search ON books USING gin (to_tsvector('simple', title || ' ' || author));

INSERT INTO books(title,author,category,total_copies) VALUES
  ('Dom Casmurro','Machado de Assis','Romance',1),
  ('O Pequeno Príncipe','Antoine de Saint-Exupéry','Infantil',1),
  ('Harry Potter','J. K. Rowling','Fantasia',1),
  ('O Poder do Hábito','Charles Duhigg','Desenvolvimento',1),
  ('Memórias Póstumas de Brás Cubas','Machado de Assis','Romance',1)
ON CONFLICT (title,author) DO NOTHING;
