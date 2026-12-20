-- Демонстраційні тарифи для портфоліо. Ціни вказані в гривнях.
INSERT INTO club_plans (id, name, price, duration_days, description, active) VALUES
  (1, '1 місяць', 199, 30, 'Повний доступ до закритого клубу на 30 днів.', 1),
  (2, '3 місяці', 499, 90, 'Повний доступ до закритого клубу на 90 днів.', 1),
  (3, '12 місяців', 1699, 365, 'Повний доступ до закритого клубу на 365 днів.', 1)
ON CONFLICT(id) DO UPDATE SET
  name = excluded.name,
  price = excluded.price,
  duration_days = excluded.duration_days,
  description = excluded.description,
  active = excluded.active;
