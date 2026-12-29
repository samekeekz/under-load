// Схема билетного магазина для уроков GraphQL.
export const SDL = `type Query {
  "Ближайшие концерты"
  concerts(first: Int = 3): [Concert!]!
  concert(id: ID!): Concert
  "Каталог по страницам: курсор вместо номера"
  catalog(first: Int = 3, after: String): CatalogConnection!
  user(id: ID!): User
  "Тот, кто спрашивает"
  me: User
}

type Mutation {
  book(concertId: ID!, seats: Int!): BookResult!
  cancel(orderId: ID!): Order
}

type Concert {
  id: ID!
  title: String!
  date: String!
  price: Int!
  hall: Hall!
  reviews(first: Int = 2): [Review!]!
  "Отвечает соседняя служба мест"
  seatsLeft: Int
}

type Hall {
  id: ID!
  name: String!
  capacity: Int!
  concerts(first: Int = 3): [Concert!]!
}

type Review {
  id: ID!
  text: String!
  stars: Int!
  author: User!
}

type User {
  id: ID!
  name: String!
  email: String
  orders(first: Int = 3): [Order!]!
}

type Order {
  id: ID!
  seats: Int!
  total: Int!
  status: String!
  concert: Concert!
}

type CatalogConnection {
  nodes: [Concert!]!
  edges: [CatalogEdge!]!
  pageInfo: PageInfo!
}

type CatalogEdge {
  cursor: String!
  node: Concert!
}

type PageInfo {
  endCursor: String
  hasNextPage: Boolean!
}

union BookResult = Booked | NotEnoughSeats | SalesClosed

type Booked {
  order: Order!
}

type NotEnoughSeats {
  left: Int!
}

type SalesClosed {
  since: String!
}`;

export interface GqlOptions { loader?: boolean; user?: 'guest' | 'alia' | 'admin'; guard?: 'entry' | 'field'; strict?: boolean; limit?: number }
/** Переключатели под редактором: урок называет, какие из них показать. */
export const TOGGLES: { [K in keyof GqlOptions]-?: { title: string; values: [GqlOptions[K], string][] } } = {
  loader: { title: 'DataLoader', values: [[false, 'выключен'], [true, 'включён']] },
  user: { title: 'Кто спрашивает', values: [['guest', 'гость'], ['alia', 'Алия'], ['admin', 'администратор']] },
  guard: { title: 'Права проверяет', values: [['entry', 'вход user(id)'], ['field', 'само поле']] },
  strict: { title: 'Поле seatsLeft', values: [[false, 'Int'], [true, 'Int!']] },
  limit: { title: 'Предел объектов', values: [[0, 'нет'], [1000, '1 000']] },
};
