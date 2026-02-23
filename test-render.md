# MarkView Test File

This is a comprehensive test file to ensure all Markdown and special features are rendering correctly in MarkView.

## 1. Text Formatting

Here is some **bold text**, some *italic text*, and some ***bold italic text***.
You can also use ~~strikethrough~~ and `inline code`.

## 2. Lists & Bullet Points

### Unordered List
* Apples
* Bananas
  * Cavendish
  * Plantain
    * Tiny plantain
* Oranges

### Ordered List
1. First item
2. Second item
   1. Sub-item A
   2. Sub-item B
3. Third item

### Task List
- [x] Write the code
- [x] Test the code
- [ ] Deploy the code
- [ ] Sleep

## 3. Blockquotes

> This is a blockquote.
> It can span multiple lines.
> 
> > And it can even be nested.

## 4. Tables

| Feature | Status | Notes |
|---------|--------|-------|
| Markdown | ✅ | Using react-markdown |
| HTML | ✅ | Using rehype-raw |
| GFM | ✅ | Tables, tasks, etc. |
| Mermaid | ✅ | Using mdx-mermaid |

## 5. Raw HTML

<div style="display: flex; gap: 10px; margin: 20px 0;">
  <span style="padding: 5px 10px; background: #3b82f6; color: white; border-radius: 4px;">React</span>
  <span style="padding: 5px 10px; background: #10b981; color: white; border-radius: 4px;">Tailwind</span>
  <span style="padding: 5px 10px; background: #f59e0b; color: white; border-radius: 4px;">Tauri</span>
</div>

## 6. Code Blocks

Here is a standard code block in TypeScript. You should be able to copy this using the copy button!

```typescript
interface User {
  id: number;
  name: string;
  role: 'admin' | 'user';
}

function greet(user: User) {
  console.log(`Hello ${user.name}!`);
}
```

Here is a Python example:

```python
def fibonacci(n):
    if n <= 1:
        return n
    return fibonacci(n-1) + fibonacci(n-2)

print([fibonacci(i) for i in range(10)])
```

## 7. Mermaid Diagrams

### Flowchart
```mermaid
graph TD;
    A[Start] --> B{Is it working?};
    B -- Yes --> C[Great!];
    B -- No --> D[Debug];
    D --> B;
```

### Sequence Diagram
```mermaid
sequenceDiagram
    participant User
    participant App
    participant OS
    
    User->>App: Opens File
    App->>OS: Request File Access
    OS-->>App: Return File Content
    App-->>User: Render Markdown
```

### State Diagram
```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Loading : User Uploads File
    Loading --> Rendering : File Read Success
    Loading --> Error : File Read Failed
    Rendering --> Idle : Complete
    Error --> Idle : Dismiss Error
```
