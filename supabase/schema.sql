-- Pulso: tabela de músicas e bucket de arquivos.
-- Rode este arquivo inteiro no SQL Editor do Supabase (uma vez).
-- Acesso: qualquer pessoa pode ler e enviar músicas (sem login).

create table if not exists public.songs (
  id text primary key,
  meta jsonb not null,
  charts jsonb not null,
  audio_path text not null,
  cover_path text not null,
  created_at bigint not null
);

alter table public.songs enable row level security;

drop policy if exists "songs leitura" on public.songs;
drop policy if exists "songs envio" on public.songs;
drop policy if exists "songs atualizacao" on public.songs;

create policy "songs leitura" on public.songs
  for select to anon, authenticated using (true);
create policy "songs envio" on public.songs
  for insert to anon, authenticated with check (true);
create policy "songs atualizacao" on public.songs
  for update to anon, authenticated using (true) with check (true);

grant select, insert, update on public.songs to anon, authenticated;

-- Bucket público para áudio e capas (leitura direta por URL).
insert into storage.buckets (id, name, public)
values ('songs', 'songs', true)
on conflict (id) do update set public = true;

drop policy if exists "arquivos leitura" on storage.objects;
drop policy if exists "arquivos envio" on storage.objects;
drop policy if exists "arquivos atualizacao" on storage.objects;

create policy "arquivos leitura" on storage.objects
  for select to anon, authenticated using (bucket_id = 'songs');
create policy "arquivos envio" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'songs');
create policy "arquivos atualizacao" on storage.objects
  for update to anon, authenticated using (bucket_id = 'songs') with check (bucket_id = 'songs');

-- Exclusão pelo app (botão "Excluir esta música"): apaga a linha e os arquivos de verdade.
-- Sem estas regras o app ainda funciona: marca a música como excluída no banco (meta.removida) e ela some
-- da lista de todo mundo; com elas, a linha e os arquivos são apagados.
drop policy if exists "songs exclusao" on public.songs;
create policy "songs exclusao" on public.songs
  for delete to anon, authenticated using (true);
grant delete on public.songs to anon, authenticated;

drop policy if exists "arquivos exclusao" on storage.objects;
create policy "arquivos exclusao" on storage.objects
  for delete to anon, authenticated using (bucket_id = 'songs');
