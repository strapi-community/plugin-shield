# Panel on another domain

"The same address" means the same protocol, domain and port, with the panel served by Strapi itself. That is the default. Some projects serve the admin panel from another place than the server, `admin.example.com` and `api.example.com` for example.

```mermaid
flowchart LR
  E([Admin's browser]) --> P[admin.example.com<br>the panel]
  E -->|no cookie from<br>another domain| S[api.example.com<br>Strapi + Shield]
```

Shield recognises an admin's browser by a cookie, and here it does not get it. Without it, everyone would look like a stranger, and real admins would be locked out during an attack. So Shield turns this part off by itself, and says so at startup.

|                                    | Same address    | Another address                                             |
| ---------------------------------- | --------------- | ----------------------------------------------------------- |
| Password guessing                  | Blocked         | Only reported                                               |
| Takeovers                          | Account cut off | Only reported, without telling new browsers from known ones |
| Everything else, lockdown included | ✅              | ✅                                                          |

## What to do about it

**Best: serve the panel from Strapi itself**, at `/admin`, which is the default. It takes three settings:

- `serveAdminPanel` in `config/admin` is not `false`.
- `url` in `config/admin` is a path such as `/admin`, or has the same protocol, domain and port as the server.
- `url` in `config/server` is the address your admins see.

Then the warning at startup is gone, and everything works.

**Otherwise,** make up for it:

- Keep strangers away from the login: allow `/admin/login` only from your network or VPN, in the proxy.
- Limit login attempts in the proxy.
- Send urgent alerts somewhere that wakes people up, because nobody steps in for you.
