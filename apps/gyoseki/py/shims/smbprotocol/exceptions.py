"""core/nas.py が受ける例外の名前だけ（デモの NAS は通信しないので、起きない）。"""


class SMBException(Exception):
    pass


class SMBConnectionClosed(SMBException):
    pass


class SMBAuthenticationError(SMBException):
    pass
