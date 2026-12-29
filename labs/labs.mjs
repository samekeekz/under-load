// Лаборатории: проекты на .NET 10, которые запускаются на своём компьютере. Условие лежит в labs/<id>/README.md.
export default [
  { id: 'race', track: 'async', title: 'Касса под нагрузкой', hook: 'Гонка, взаимная блокировка и отчёт, который всех держит', min: 60, docker: false },
  { id: 'isolation', track: 'postgres', title: 'Транзакции, которые врут', hook: 'Лишние билеты, концерт без дежурных и письма, отправленные дважды', min: 90, docker: true },
  { id: 'efcore', track: 'postgres', title: 'Сорок запросов на страницу', hook: 'N+1, взорвавшийся Include и отмена заказов через память', min: 75, docker: true },
  { id: 'idempotency', track: 'aspnet', title: 'API, который можно повторять', hook: 'Два сервера, потерянный ответ банка и ровно одно списание', min: 90, docker: true },
  { id: 'stampede', track: 'redis', title: 'Шторм кэша', hook: 'Четыре сервера, один истёкший ключ и база, которую спросили один раз', min: 75, docker: true },
  { id: 'limiter', track: 'redis', title: 'Ограничитель на всех', hook: 'Предел, который не обойти на границе окна, и что делать без Redis', min: 60, docker: true },
  { id: 'consumer', track: 'kafka', title: 'Потребитель, который терпит повторы', hook: 'Дубли, сломанные сообщения, молчащая база и обновление посреди дня', min: 90, docker: true },
  { id: 'outbox', track: 'kafka', title: 'Outbox своими руками', hook: 'Оплата без Kafka, три отправителя и событие, о котором нельзя забыть', min: 90, docker: true },
  { id: 'graphql', track: 'graphql', title: 'GraphQL без сюрпризов', hook: 'Сотня запросов вместо трёх, чужая почта и перебор паролей одним запросом', min: 90, docker: true },
  { id: 'resilience', track: 'microservices', title: 'Сосед, который лежит', hook: 'Таймауты, повторы с ключом, предохранитель и старт продаж', min: 60, docker: false },
  { id: 'saga', track: 'microservices', title: 'Покупка через три сервиса', hook: 'Процесс убивают на каждом шаге, а деньги и места всё равно сходятся', min: 120, docker: true },
  { id: 'load', track: 'scaling', title: 'Нагрузочный тест, который не врёт', hook: 'Генератор, который не ждёт вместе с сервером, и магазин на 300 страниц в секунду', min: 75, docker: false },
];
