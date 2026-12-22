import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { crc32 } from 'node:zlib'
import { openPromise } from 'yauzl'
import { PDFDocument } from 'pdf-lib'
import { Problem } from './error'

export interface Original { filename:string; bytes:number; sha256:string }

export function checkSize(bytes:number) {
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 200000000)
    throw new Problem(422,'请选择 1 字节至 200 MB 的文件')
}

async function validate(path:string, name:string) {
  if (name.toLowerCase().endsWith('.pdf')) {
    const bytes = await readFile(path)
    if (!bytes.subarray(0,5).equals(Buffer.from('%PDF-')) || !bytes.subarray(-1024).includes('%%EOF'))
      throw new Error('PDF 不完整')
    const doc = await PDFDocument.load(bytes, {throwOnInvalidObject:true})
    if (!doc.getPageCount()) throw new Error('空 PDF')
    return
  }
  const zip = await openPromise(path)
  let total = 0
  let files = 0
  try {
    for await (const entry of zip.eachEntry()) {
      const header = await zip.readLocalFileHeaderPromise(entry)
      if (!header.fileName.equals(entry.fileNameRaw)) throw new Error('压缩目录与文件名不一致')
      if (entry.fileName.endsWith('/')) continue
      total += entry.uncompressedSize
      if (total > 1000000000 || ++files > 20000) throw new Error('压缩内容过大')
      let checksum = 0
      for await (const chunk of await zip.openReadStreamPromise(entry)) checksum = crc32(chunk,checksum)
      if (checksum !== entry.crc32) throw new Error('校验不匹配')
    }
    if (!files) throw new Error('空压缩包')
  } finally { zip.close() }
}

export async function save(dir:string, filename:string, stream:Readable, expected:number, restore?:Original) {
  checkSize(expected)
  if (!/^[^/\\\x00-\x1f]{1,180}\.(zip|pdf)$/i.test(filename)) throw new Problem(422,'仅支持 ZIP 或 PDF')
  const temp = join(dir,randomUUID()+'.part')
  const hash = createHash('sha256')
  let bytes = 0
  try {
    await pipeline(stream,new Transform({
      transform(chunk,_,done) {
        bytes += chunk.length
        if (bytes > expected) return done(new Problem(422,'文件大小不符'))
        hash.update(chunk)
        done(null,chunk)
      }
    }),createWriteStream(temp,{flags:'wx',mode:0o600}))
    if (bytes !== expected) throw new Problem(422,'上传不完整，请重新选择文件')
    const sha256 = hash.digest('hex')
    if (restore && restore.sha256 !== sha256) throw new Problem(422,'备份与原件校验值不一致')
    try { await validate(temp,restore ? restore.filename : filename) }
    catch { throw new Problem(422,'无法读取文件。请检查格式、完整性、加密状态和解压大小') }
    await rename(temp,join(dir,sha256))
    return { filename, bytes, sha256 }
  } finally { await rm(temp,{force:true}) }
}

export async function verify(dir:string, file:Original) {
  const path = join(dir,file.sha256)
  const hash = createHash('sha256')
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    throw new Problem(409,'原件丢失，请恢复备份')
  }
  if (hash.digest('hex') !== file.sha256) throw new Problem(409,'原件已损坏，请恢复备份')
  return path
}
