NEW_EMAIL = b"proud-jingoist@protonmail.com" 
NEW_NAME  = b"A Citizen of the United States" 

if commit.author_email != NEW_EMAIL:  
    commit.author_email = NEW_EMAIL   
    commit.author_name  = NEW_NAME   

if commit.committer_email != NEW_EMAIL:  
    commit.committer_email = NEW_EMAIL   
    commit.committer_name  = NEW_NAME    
