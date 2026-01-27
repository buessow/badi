select dow, hour, 
       round(avg(fill)) as avg_fill, 
       max(fill), min(fill),
       round(100 * (max(fill)- min(fill)) / max(fill)) as diff_percent, 
       count(*) as weeks 
  from (
select EXTRACT(DOW FROM time) AS dow,
       EXTRACT(HOUR FROM time) as hour,
       EXTRACT(WEEK FROM time) as week,
       max(currentfill) as fill,
       count(*) as count
  from occup 
 where uid='SSD-4'
   group by dow, hour, week
 )
 where hour between 6 and 21
 group by dow, hour
   

select max(time), count(*) from occup