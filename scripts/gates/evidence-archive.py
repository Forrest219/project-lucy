"""Read bounded ZIP or tar members via pipes. Never extract paths or execute files."""
import io
import struct
import sys
import tarfile
import zipfile

LIMIT = 64 * 1024 * 1024
remaining = LIMIT
source = io.BytesIO(sys.stdin.buffer.read(LIMIT + 1))


def emit(index, name, size, stream):
    global remaining
    path = name.encode("utf-8")
    remaining -= size + len(path) + 8
    if index >= 8192 or size < 0 or remaining < 0:
        raise ValueError("limit")
    data = stream.read(size + 1)
    if len(data) != size:
        raise ValueError("length")
    sys.stdout.buffer.write(struct.pack(">II", len(path), size) + path + data)


if zipfile.is_zipfile(source):
    with zipfile.ZipFile(source) as archive:
        for i, member in enumerate(archive.infolist()):
            if not member.is_dir():
                with archive.open(member) as contents:
                    emit(i, member.filename, member.file_size, contents)
else:
    source.seek(0)
    with tarfile.open(fileobj=source, mode="r:") as archive:
        for i, member in enumerate(archive):
            if member.isfile():
                with archive.extractfile(member) as contents:
                    emit(i, member.name, member.size, contents)
            elif not member.isdir():
                raise ValueError("unsupported archive member")
