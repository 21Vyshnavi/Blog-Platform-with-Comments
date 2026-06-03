const state = {
  currentUser: null,
  posts: [],
  activePost: null,
  editingPostId: null,
};

const els = {
  sessionChip: document.getElementById('sessionChip'),
  loginForm: document.getElementById('loginForm'),
  registerForm: document.getElementById('registerForm'),
  postForm: document.getElementById('postForm'),
  logoutBtn: document.getElementById('logoutBtn'),
  refreshBtn: document.getElementById('refreshBtn'),
  postsGrid: document.getElementById('postsGrid'),
  postDialog: document.getElementById('postDialog'),
  detailMeta: document.getElementById('detailMeta'),
  detailTitle: document.getElementById('detailTitle'),
  detailContent: document.getElementById('detailContent'),
  commentsList: document.getElementById('commentsList'),
  commentForm: document.getElementById('commentForm'),
  editBtn: document.getElementById('editBtn'),
  toast: document.getElementById('toast'),
  tabs: [...document.querySelectorAll('.tab')],
};

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value));
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    credentials: 'same-origin',
    ...options,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || 'Request failed');
  }
  return payload;
}

function showToast(message, tone = 'info') {
  els.toast.textContent = message;
  els.toast.dataset.tone = tone;
  els.toast.classList.add('is-visible');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 2600);
}

function setTab(tabName) {
  const isLogin = tabName === 'login';
  els.tabs.forEach((tab) => tab.classList.toggle('is-active', tab.dataset.tab === tabName));
  els.loginForm.classList.toggle('is-hidden', !isLogin);
  els.registerForm.classList.toggle('is-hidden', isLogin);
}

function updateSessionChip() {
  if (!state.currentUser) {
    els.sessionChip.textContent = 'Signed out';
    return;
  }
  els.sessionChip.textContent = `Signed in as ${state.currentUser.name}`;
}

function renderPosts() {
  if (!state.posts.length) {
    els.postsGrid.innerHTML = `
      <article class="post-card">
        <h4>No posts yet</h4>
        <p>Be the first to publish a story and start the comment thread.</p>
      </article>
    `;
    return;
  }

  els.postsGrid.innerHTML = state.posts
    .map((post) => {
      const authorName = post.author?.name || 'Unknown author';
      const canEdit = state.currentUser && post.author?.id === state.currentUser.id;
      return `
        <article class="post-card">
          <div class="post-meta">
            <span>${escapeHtml(authorName)}</span>
            <span>${formatDate(post.createdAt)}</span>
            <span>${post.commentCount} comments</span>
          </div>
          <h4>${escapeHtml(post.title)}</h4>
          <p>${escapeHtml(post.excerpt)}</p>
          <div class="post-actions">
            <button class="ghost-btn" data-open-post="${post.id}" type="button">Read post</button>
            ${
              canEdit
                ? `<button class="ghost-btn" data-edit-post="${post.id}" type="button">Edit</button>
                   <button class="ghost-btn" data-delete-post="${post.id}" type="button">Delete</button>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');
}

function renderComments(comments) {
  if (!comments.length) {
    els.commentsList.innerHTML = `
      <article class="comment-card">
        <p>No comments yet. Be the first to start the discussion.</p>
      </article>
    `;
    return;
  }

  els.commentsList.innerHTML = comments
    .map((comment) => {
      const canDelete =
        state.currentUser &&
        (comment.author?.id === state.currentUser.id ||
          state.activePost?.author?.id === state.currentUser.id);
      return `
        <article class="comment-card">
          <header>
            <div class="comment-meta">
              <strong>${escapeHtml(comment.author?.name || 'Unknown user')}</strong>
              <span>${formatDate(comment.createdAt)}</span>
            </div>
            ${
              canDelete
                ? `<button class="ghost-btn" data-delete-comment="${comment.id}" type="button">Delete</button>`
                : ''
            }
          </header>
          <p>${escapeHtml(comment.body)}</p>
        </article>
      `;
    })
    .join('');
}

function openPostDialog(post) {
  state.activePost = post;
  els.detailMeta.textContent = `${post.author?.name || 'Unknown author'} · ${formatDate(post.createdAt)} · ${post.commentCount} comments`;
  els.detailTitle.textContent = post.title;
  els.detailContent.textContent = post.content;
  els.editBtn.classList.toggle('is-hidden', !state.currentUser || post.author?.id !== state.currentUser.id);
  renderComments(post.comments || []);
  els.postDialog.showModal();
}

function resetPostForm() {
  state.editingPostId = null;
  els.postForm.reset();
  els.postForm.querySelector('button[type="submit"]').textContent = 'Publish post';
}

async function loadSession() {
  const payload = await api('/api/me', { method: 'GET', headers: {} });
  state.currentUser = payload.user;
  updateSessionChip();
  els.logoutBtn.classList.toggle('is-hidden', !state.currentUser);
  els.postForm.classList.toggle('is-hidden', !state.currentUser);
  els.commentForm.classList.toggle('is-hidden', !state.currentUser);
  return payload.user;
}

async function loadPosts() {
  const payload = await api('/api/posts', { method: 'GET', headers: {} });
  state.posts = payload.posts;
  renderPosts();
}

async function loadActivePost(postId) {
  const payload = await api(`/api/posts/${postId}`, { method: 'GET', headers: {} });
  openPostDialog(payload.post);
}

els.tabs.forEach((tab) => {
  tab.addEventListener('click', () => setTab(tab.dataset.tab));
});

els.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(els.loginForm);
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: formData.get('email'),
        password: formData.get('password'),
      }),
    });
    await bootstrap();
    showToast('Welcome back.');
    els.loginForm.reset();
  } catch (error) {
    showToast(error.message, 'error');
  }
});

els.registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(els.registerForm);
  try {
    await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: formData.get('name'),
        email: formData.get('email'),
        password: formData.get('password'),
      }),
    });
    await bootstrap();
    showToast('Account created.');
    els.registerForm.reset();
  } catch (error) {
    showToast(error.message, 'error');
  }
});

els.logoutBtn.addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
    state.currentUser = null;
    state.editingPostId = null;
    await bootstrap();
    showToast('Signed out.');
  } catch (error) {
    showToast(error.message, 'error');
  }
});

els.refreshBtn.addEventListener('click', async () => {
  await loadPosts();
  showToast('Feed refreshed.');
});

els.postForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(els.postForm);
  const isEditing = Boolean(state.editingPostId);

  try {
    const payload = {
      title: formData.get('title'),
      content: formData.get('content'),
    };

    const result = await api(isEditing ? `/api/posts/${state.editingPostId}` : '/api/posts', {
      method: isEditing ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });

    showToast(isEditing ? 'Post updated.' : 'Post published.');
    resetPostForm();
    await loadPosts();

    if (isEditing) {
      await loadActivePost(result.post.id);
    }
  } catch (error) {
    showToast(error.message, 'error');
  }
});

els.editBtn.addEventListener('click', () => {
  if (!state.activePost) return;
  state.editingPostId = state.activePost.id;
  els.postForm.title.value = state.activePost.title;
  els.postForm.content.value = state.activePost.content;
  els.postForm.querySelector('button[type="submit"]').textContent = 'Update post';
  els.postDialog.close();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

els.commentForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.activePost) return;

  const formData = new FormData(els.commentForm);
  try {
    await api(`/api/posts/${state.activePost.id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: formData.get('body') }),
    });
    els.commentForm.reset();
    await loadActivePost(state.activePost.id);
    await loadPosts();
    showToast('Comment added.');
  } catch (error) {
    showToast(error.message, 'error');
  }
});

els.postsGrid.addEventListener('click', async (event) => {
  const openButton = event.target.closest('[data-open-post]');
  const editButton = event.target.closest('[data-edit-post]');
  const deleteButton = event.target.closest('[data-delete-post]');

  if (openButton) {
    await loadActivePost(openButton.dataset.openPost);
    return;
  }

  if (editButton) {
    const post = state.posts.find((entry) => entry.id === editButton.dataset.editPost);
    if (!post) return;
    state.editingPostId = post.id;
    els.postForm.title.value = post.title;
    els.postForm.content.value = post.content;
    els.postForm.querySelector('button[type="submit"]').textContent = 'Update post';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast('Post loaded into editor.');
    return;
  }

  if (deleteButton && confirm('Delete this post and all of its comments?')) {
    try {
      await api(`/api/posts/${deleteButton.dataset.deletePost}`, {
        method: 'DELETE',
        body: '{}',
      });
      await loadPosts();
      showToast('Post deleted.');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }
});

els.commentsList.addEventListener('click', async (event) => {
  const deleteButton = event.target.closest('[data-delete-comment]');
  if (!deleteButton) return;
  try {
    await api(`/api/comments/${deleteButton.dataset.deleteComment}`, {
      method: 'DELETE',
      body: '{}',
    });
    await loadActivePost(state.activePost.id);
    await loadPosts();
    showToast('Comment deleted.');
  } catch (error) {
    showToast(error.message, 'error');
  }
});

els.postDialog.addEventListener('close', () => {
  state.activePost = null;
});

async function bootstrap() {
  await loadSession();
  await loadPosts();
  if (!state.currentUser) {
    resetPostForm();
  }
  updateSessionChip();
}

setTab('login');
bootstrap().catch((error) => {
  showToast(error.message, 'error');
});
