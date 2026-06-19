-- Loop R7 (Jordan, Closer): surface the NEPQ Turn-4 consequence answer
-- on the lead row so the coach's PreCallPrepCard can render it as a
-- pull-quote. The qualifier prompt explicitly tells the LLM to ask
-- "what does this cost you in 90 days" at Turn 4, that answer is the
-- close. Pulling it out of qualifier_messages on every render is heavy;
-- denormalize once on completion.

alter table leads
  add column if not exists consequence_quote text;
