// Лаборатории: проекты на .NET 10, которые запускаются на своём компьютере. Условие лежит в labs/<id>/README.md.
export default [
  { id: 'race', track: 'async', title: 'Касса под нагрузкой', hook: 'Гонка, взаимная блокировка и отчёт, который всех держит', min: 60, docker: false },
  { id: 'isolation', track: 'postgres', title: 'Транзакции, которые врут', hook: 'Лишние билеты, концерт без дежурных и письма, отправленные дважды', min: 90, docker: true },
  { id: 'efcore', track: 'postgres', title: 'Сорок запросов на страницу', hook: 'N+1, взорвавшийся Include и отмена заказов через память', min: 75, docker: true },
  { id: 'idempotency', track: 'aspnet', title: 'API, который можно повторять', hook: 'Два сервера, потерянный ответ банка и ровно одно списание', min: 90, docker: true },
];
