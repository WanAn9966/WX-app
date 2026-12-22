export type Kind = 'project' | 'interview' | 'other'

export interface Card {
  id: string
  title: string
  tags: string[]
  kind: Kind
  preview: string
  contents: string
  audience: string
  environment: string
  version: string
  filename: string
  bytes: number
  priceFen: number
  publishedAt: string
  icon: string
  tone: string
}

export type LocalCard = Card & {description:string; contact:string; license:string}
export const localCards: LocalCard[] = []

export const cards: Card[] = [
  {
    id: 'campus', title: '校园二手交易项目', kind: 'project',
    tags: ['Java', 'Spring Boot'], publishedAt: '2026-12-21', priceFen: 2990,
    filename: 'campus-v1.zip', bytes: 32600000, version: '1.0', icon: 'CodeXml', tone: 'blue',
    audience: '适合有 Java 基础、准备完成第一个全栈项目的同学。',
    preview: '登录后可以发布闲置物品、按分类检索和管理订单。部署时先导入建表脚本，再配置本地数据库连接。',
    environment: 'JDK 17 和 MySQL 8',
    contents: '完整源码、建表脚本和部署说明。不含服务器、第三方密钥或代部署服务。'
  },
  {
    id: 'java', title: 'Java 高频面试题集', kind: 'interview',
    tags: ['Java', 'JVM', '并发'], publishedAt: '2026-12-20', priceFen: 990,
    filename: 'java-v1.pdf', bytes: 4200000, version: '1.0', icon: 'BookOpen', tone: 'orange',
    audience: '适合准备 Java 开发岗面试的同学。',
    preview: '问　为什么把 count 声明为 volatile，执行 count++ 仍会丢失更新？\n答　读取、加一和写回是分开的操作。两个线程可能读到同一个旧值。',
    environment: 'PDF 阅读器', contents: '集合、并发、JVM 等 120 道题与参考答案。'
  },
  {
    id: 'library', title: '图书借阅管理系统', kind: 'project',
    tags: ['Python', 'Django'], publishedAt: '2026-12-19', priceFen: 1990,
    filename: 'library-v1.zip', bytes: 15800000, version: '1.0', icon: 'Library', tone: 'teal',
    audience: '适合刚接触服务端开发的同学。',
    preview: '读者用书名查询馆藏，借书后可以查看归还期限。管理员可以按书号查询借阅记录。',
    environment: 'Python 3.11 和 Django 5', contents: '源码、样本数据和启动说明。'
  },
  {
    id: 'mysql', title: 'MySQL 索引速查手册', kind: 'other',
    tags: ['MySQL', '数据库'], publishedAt: '2026-12-18', priceFen: 590,
    filename: 'index-v1.pdf', bytes: 2100000, version: '1.0', icon: 'Database', tone: 'navy',
    audience: '适合复习数据库基础的同学。',
    preview: '联合索引 (a, b) 可用于按 a 查找，也可用于按 a 和 b 组合查找。',
    environment: 'PDF 阅读器', contents: '索引示例、执行计划和常见问题，共 18 页。'
  },
  {
    id: 'network', title: '计算机网络面试题', kind: 'interview',
    tags: ['TCP/IP', 'HTTP'], publishedAt: '2026-12-17', priceFen: 890,
    filename: 'network-v1.pdf', bytes: 3800000, version: '1.0', icon: 'Network', tone: 'violet',
    audience: '适合复习计算机网络基础的同学。',
    preview: '问　TCP 建立连接时要同步什么？\n答　双方各自的初始序列号，并确认对方的初始序列号。',
    environment: 'PDF 阅读器', contents: '80 道题及答案详解。'
  }
]

export function filterItems(items: Card[], query: string, kind: Kind | 'all'): Card[] {
  const term = query.trim().toLowerCase()
  return items.filter(item =>
    (kind === 'all' || item.kind === kind) &&
    [item.title, ...item.tags].some(value => value.toLowerCase().includes(term))
  ).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
}

export function getCard(id: string) {
  const card = cards.find(item => item.id === id)
  if (!card) throw new Error('找不到演示资料')
  return card
}

export function display(card: Card) {
  return {
    ...card,
    price: (card.priceFen / 100).toFixed(2),
    size: (card.bytes / 1000000).toFixed(1) + ' MB',
    format: card.filename.toLowerCase().endsWith('.zip') ? 'ZIP' : 'PDF',
    keywords: card.tags.join(' · ')
  }
}
