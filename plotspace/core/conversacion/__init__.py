"""The Chat view of a terminal: the same CLI session, read from its own transcript and written through its own prompt.

lectores   transcript rows → items (pure)            seguidor    follows the file, page by page
vinculo    which transcript belongs to a terminal    vivo        the answer while it is written
caja       reads the prompt box and footer (pure)    envio       the only way to type in a CLI
pendientes permissions and questions from the hooks  sala        what an open Chat follows and tells
sesiones   past conversations of a project           comandos    what «/» offers in each CLI"""
