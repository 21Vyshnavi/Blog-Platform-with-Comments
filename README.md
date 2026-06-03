# Blog Platform with Comments

This project is a lightweight full-stack blogging platform with:

- user registration and login
- create, edit, and delete blog posts
- authenticated comments
- RESTful JSON APIs
- file-backed persistent storage

## Run

```bash
npm start
```

Then open `http://localhost:3000`.

## API

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/me`
- `GET /api/posts`
- `POST /api/posts`
- `GET /api/posts/:id`
- `PUT /api/posts/:id`
- `DELETE /api/posts/:id`
- `POST /api/posts/:id/comments`
- `DELETE /api/comments/:id`
